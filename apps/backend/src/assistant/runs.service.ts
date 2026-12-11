import { randomUUID } from 'node:crypto';
import { Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity.js';
import { applyRunEvent, withoutPrompts, type AssistantRun, type AssistantStreamEvent, type ConversationMessage, type RunStato, type RunSummary } from '@attipa/shared-types';
import { AssistantRunRow } from '../entities/assistant-run.entity.js';

/** Ogni quanto il giro in corso si salva nel DB (un backend che cade perde al più questo). */
const FLUSH_MS = 2000;

type Listener = (e: AssistantStreamEvent) => void;

/** Giro in corso: lo stato completo (per chi si collega dopo) e il salvataggio periodico. */
export interface RunHandle {
  readonly id: string;
  publish(e: AssistantStreamEvent): void;
  finish(stato: Exclude<RunStato, 'in_corso'>, end: { messaggio?: ConversationMessage; errore?: string }): Promise<void>;
}

const toRun = (r: AssistantRunRow): AssistantRun => ({
  id: r.id,
  stato: r.stato,
  domanda: r.domanda,
  inizio: r.inizio.toISOString(),
  fine: r.fine?.toISOString() ?? null,
  passi: r.passi,
  testo: r.testo,
  chiamate: r.chiamate,
  errore: r.errore,
  messaggioId: r.messaggio,
});

/**
 * Giri dell'assistente: salvati nel DB (ragionamento, passi, testo, esito) e trasmessi a chi segue la conversazione
 * dal canale live. Stato in memoria di questo processo: con più istanze il live vale solo su quella del giro.
 */
@Injectable()
export class RunsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RunsService.name);
  private readonly current = new Map<string, AssistantRun>();
  private readonly listeners = new Map<string, Set<Listener>>();

  /** Avvio di questo processo: i giri «in corso» iniziati prima sono di un processo caduto. */
  private readonly bootedAt = new Date();

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Giri rimasti «in corso» da un processo caduto: non finiranno più. */
  async onApplicationBootstrap(): Promise<void> {
    await this.ds
      .getRepository(AssistantRunRow)
      .createQueryBuilder()
      .update()
      .set({ stato: 'errore', errore: 'Backend riavviato durante la risposta', fine: () => 'now()' })
      .where('stato = :s AND inizio < :t', { s: 'in_corso', t: this.bootedAt })
      .execute();
  }

  /** Iscrizione al canale live: subito il giro in corso (se c'è), poi gli eventi. */
  subscribe(convId: string, fn: Listener): () => void {
    let set = this.listeners.get(convId);
    if (!set) this.listeners.set(convId, (set = new Set()));
    set.add(fn);
    const run = this.current.get(convId);
    if (run) fn({ tipo: 'giro', giro: withoutPrompts(run) });
    return () => {
      set.delete(fn);
      if (!set.size && this.listeners.get(convId) === set) this.listeners.delete(convId);
    };
  }

  /** Evento a chi segue la conversazione (es. la coda cambiata). */
  publish(convId: string, e: AssistantStreamEvent): void {
    for (const fn of this.listeners.get(convId) ?? []) {
      try {
        fn(e);
      } catch {
        // un iscritto che fallisce non ferma il giro né gli altri
      }
    }
  }

  async start(convId: string, domanda: string): Promise<RunHandle> {
    const repo = this.ds.getRepository(AssistantRunRow);
    const id = randomUUID();
    await repo.insert({ id, conversazione: convId, stato: 'in_corso', domanda });
    let run = toRun(await repo.findOneByOrFail({ id }));
    this.current.set(convId, run);
    this.publish(convId, { tipo: 'giro', giro: withoutPrompts(run) });
    let timer: NodeJS.Timeout | null = null;
    // Cast: i tipi parziali di TypeORM non accettano Record<string, unknown> nei jsonb.
    const progress = (): QueryDeepPartialEntity<AssistantRunRow> => ({ passi: run.passi, testo: run.testo, chiamate: run.chiamate }) as QueryDeepPartialEntity<AssistantRunRow>;
    // Salvataggi in fila: uno lento non può arrivare dopo quello finale e riscriverlo con dati vecchi.
    let saving: Promise<unknown> = Promise.resolve();
    const flush = () => {
      timer = null;
      saving = saving
        .then(() => repo.update(id, progress()))
        .catch((e: unknown) => this.logger.warn(`Salvataggio del giro non riuscito (${e instanceof Error ? e.name : 'errore'})`));
    };
    return {
      id,
      publish: (e) => {
        run = applyRunEvent(run, e);
        if (this.current.get(convId)?.id === id) this.current.set(convId, run);
        // Il prompt resta nel giro salvato: troppo pesante per il canale live.
        if (e.tipo !== 'prompt') this.publish(convId, e);
        timer ??= setTimeout(flush, FLUSH_MS);
      },
      finish: async (stato, end) => {
        if (timer) clearTimeout(timer);
        timer = null;
        await saving;
        if (this.current.get(convId)?.id === id) this.current.delete(convId);
        await repo.update(id, {
          ...progress(),
          stato,
          fine: new Date(),
          errore: end.errore ?? null,
          messaggio: end.messaggio?.id ?? null,
        });
        this.publish(convId, end.messaggio ? { tipo: 'fine', messaggio: end.messaggio } : { tipo: 'errore', messaggio: end.errore ?? 'Errore' });
      },
    };
  }

  async get(convId: string, runId: string): Promise<AssistantRun> {
    const r = await this.ds.getRepository(AssistantRunRow).findOneBy({ id: runId, conversazione: convId });
    if (!r) throw new NotFoundException('giro non trovato');
    return toRun(r);
  }

  /** Giri in errore senza risposta, in ordine. */
  async failed(convId: string): Promise<RunSummary[]> {
    const rows = await this.ds.getRepository(AssistantRunRow).find({
      where: { conversazione: convId, stato: 'errore' },
      select: { id: true, stato: true, domanda: true, inizio: true, errore: true },
      order: { inizio: 'ASC' },
    });
    return rows.map((r) => ({ id: r.id, stato: r.stato, domanda: r.domanda, inizio: r.inizio.toISOString(), errore: r.errore }));
  }
}
