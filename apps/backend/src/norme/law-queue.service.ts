import { randomUUID } from 'node:crypto';
import { HttpException, Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { LawImport, LawJobAction, LawJobOrigin, LawJobState } from '../entities/law-import.entity.js';

/** Priorità della coda (più bassa = prima): assistente > admin > aggiornamento > catalogo. */
export const PRIORITY: Record<LawJobOrigin, number> = { assistente: 0, admin: 1, aggiornamento: 2, catalogo: 3 };
export const MAX_ATTEMPTS = 3;
/** Un lavoro `in_corso` da più di tanto è di una replica caduta: torna in coda. */
export const STALE_MINUTES = 10;
const KEEP_DONE_DAYS = 30;
const DAY_MS = 24 * 3600 * 1000;

export type LawJobHandler = (job: LawImport) => Promise<Record<string, unknown> | null>;

export interface LawJobStatus {
  stato: LawJobState;
  esito: Record<string, unknown> | null;
  errore: string | null;
  /** Posizione in coda (1 = il prossimo); null se non è in coda. */
  posizione: number | null;
}

interface Row {
  id: string;
  azione: LawJobAction;
  chiave: string;
  richiesta: Record<string, unknown> | null;
  origine: LawJobOrigin;
  priorita: number;
  stato: LawJobState;
  tentativi: number;
  ultimo_errore: string | null;
  esito: Record<string, unknown> | null;
  richiesto_da: string | null;
  creato: Date;
  iniziato: Date | null;
  finito: Date | null;
  esecutore: string | null;
}

const toJob = (r: Row): LawImport => ({
  id: r.id,
  azione: r.azione,
  chiave: r.chiave,
  richiesta: r.richiesta,
  origine: r.origine,
  priorita: r.priorita,
  stato: r.stato,
  tentativi: r.tentativi,
  ultimoErrore: r.ultimo_errore,
  esito: r.esito,
  richiestoDa: r.richiesto_da,
  creato: r.creato,
  iniziato: r.iniziato,
  finito: r.finito,
  esecutore: r.esecutore,
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Coda unica di tutte le chiamate a Normattiva (spec catalogo-leggi §5). Un consumatore per replica prende
 * il lavoro più urgente con `FOR UPDATE SKIP LOCKED`; il gateway serializza comunque i download.
 * I gestori delle azioni li registra chi le conosce (NormeService).
 */
@Injectable()
export class LawQueueService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('LawQueue');
  private readonly handlers = new Map<LawJobAction, LawJobHandler>();
  private running = false;
  private wake: (() => void) | null = null;
  private lastCleanup = 0;
  /** Lavoro in esecuzione su questa istanza: allo spegnimento torna in coda. */
  private current: LawImport | null = null;
  /** Attesa quando la coda è vuota (ms). */
  pollMs = 2000;
  /** Attesa prima del 2° e del 3° tentativo (s): un gateway che si riavvia non manda tutto il catalogo in errore. */
  retryDelaysS = [60, 300];
  /**
   * Dopo un lavoro dell'assistente il consumatore aspetta il suo seguito (risolvi → scarica) prima di prendere
   * un lavoro meno urgente: l'assistente aspetta al più il download in corso (spec §5).
   */
  assistantGraceMs = 1500;

  /** Ciclo del consumatore in corso (finisce dopo stop()). */
  private looping: Promise<void> = Promise.resolve();

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  onModuleInit(): void {
    this.start();
  }

  /** Spegnimento pulito: il lavoro in corso torna in coda subito, senza contare il tentativo. */
  async onApplicationShutdown(): Promise<void> {
    this.stop();
    const job = this.current;
    this.current = null;
    if (job) await this.release(job).catch(() => undefined);
    // Nessun lavoro in esecuzione: il ciclo esce presto (attesa interrotta, o claim appena fatto che rimette in coda);
    // si aspetta, così un lavoro preso mentre ci si spegne è già tornato in coda.
    else await this.looping;
  }

  register(azione: LawJobAction, handler: LawJobHandler): void {
    this.handlers.set(azione, handler);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.looping = this.loop().catch(() => undefined);
  }

  stop(): void {
    this.running = false;
    this.wake?.();
  }

  /** Accoda; se c'è già un lavoro attivo uguale restituisce quello (con la priorità più alta tra le due). */
  async enqueue(job: { azione: LawJobAction; chiave: string; richiesta?: Record<string, unknown>; origine: LawJobOrigin; richiestoDa?: string }): Promise<string> {
    const [row] = (await this.ds.query(
      `INSERT INTO law_imports (id, azione, chiave, richiesta, origine, priorita, richiesto_da)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (azione, chiave) WHERE stato IN ('in_coda','in_corso')
       DO UPDATE SET priorita = LEAST(law_imports.priorita, EXCLUDED.priorita),
         origine = CASE WHEN EXCLUDED.priorita < law_imports.priorita THEN EXCLUDED.origine ELSE law_imports.origine END
       RETURNING id`,
      [randomUUID(), job.azione, job.chiave.slice(0, 255), job.richiesta ?? null, job.origine, PRIORITY[job.origine], job.richiestoDa ?? null],
    )) as { id: string }[];
    this.wake?.();
    return row!.id;
  }

  /** Stato del lavoro, aspettando al massimo `ms` che finisca. */
  async wait(id: string, ms: number): Promise<LawJobStatus> {
    const until = Date.now() + ms;
    for (;;) {
      const s = await this.status(id);
      if (s.stato === 'fatto' || s.stato === 'errore' || Date.now() >= until) return s;
      await sleep(Math.min(250, Math.max(10, until - Date.now())));
    }
  }

  async status(id: string): Promise<LawJobStatus> {
    const [r] = (await this.ds.query(
      `SELECT j.stato, j.esito, j.ultimo_errore,
         CASE WHEN j.stato = 'in_coda' THEN (SELECT count(*)::int + 1 FROM law_imports o
           WHERE o.stato = 'in_coda' AND o.id <> j.id AND (o.priorita, o.creato) < (j.priorita, j.creato)) END AS posizione
       FROM law_imports j WHERE j.id = $1`,
      [id],
    )) as { stato: LawJobState; esito: Record<string, unknown> | null; ultimo_errore: string | null; posizione: number | null }[];
    if (!r) return { stato: 'errore', esito: null, errore: 'lavoro non trovato', posizione: null };
    return { stato: r.stato, esito: r.esito, errore: r.ultimo_errore, posizione: r.posizione };
  }

  /** Aspetta che la coda si svuoti (lavori in coda o in corso), al massimo `ms`. */
  async drain(ms: number): Promise<boolean> {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const s = await this.summary();
      if (!s.in_coda && !s.in_corso) return true;
      await sleep(50);
    }
    return false;
  }

  async retryErrors(): Promise<number> {
    // Un errore con un lavoro uguale già attivo resta com'è (l'indice unico lo vieterebbe).
    const rows = (await this.ds.query(
      `UPDATE law_imports j SET stato = 'in_coda', tentativi = 0, ultimo_errore = NULL, finito = NULL
       WHERE j.stato = 'errore' AND NOT EXISTS (SELECT 1 FROM law_imports a
         WHERE a.azione = j.azione AND a.chiave = j.chiave AND a.stato IN ('in_coda','in_corso'))
         AND j.id = (SELECT e.id FROM law_imports e WHERE e.azione = j.azione AND e.chiave = j.chiave AND e.stato = 'errore'
           ORDER BY e.creato DESC LIMIT 1)
       RETURNING j.id`,
    )) as unknown[];
    const n = Array.isArray(rows[0]) ? (rows[0] as unknown[]).length : rows.length;
    this.wake?.();
    return n;
  }

  async summary(): Promise<Record<'in_coda' | 'in_corso' | 'errore', number>> {
    const rows = (await this.ds.query(
      `SELECT stato, count(*)::int AS n FROM law_imports WHERE stato IN ('in_coda','in_corso','errore') GROUP BY stato`,
    )) as { stato: 'in_coda' | 'in_corso' | 'errore'; n: number }[];
    const out = { in_coda: 0, in_corso: 0, errore: 0 };
    for (const r of rows) out[r.stato] = r.n;
    return out;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      let job: LawImport | null = null;
      try {
        await this.cleanup();
        job = await this.claim();
      } catch (e) {
        if (this.running) this.log.warn(`Coda Normattiva: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (!job) {
        await this.idle(this.pollMs);
        continue;
      }
      if (!this.running) {
        // Fermato durante il claim: il lavoro torna in coda subito, senza aspettare STALE_MINUTES.
        await this.release(job).catch(() => undefined);
        break;
      }
      this.current = job;
      try {
        await this.run(job);
      } catch (e) {
        // Esito non salvato (DB giù): il lavoro resta in_corso e torna in coda dopo STALE_MINUTES.
        this.log.warn(`Coda Normattiva, esito di ${job.id} non salvato: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        if (this.current === job) this.current = null;
      }
      if (job.priorita === PRIORITY.assistente && this.assistantGraceMs > 0 && this.running) await this.idle(this.assistantGraceMs);
    }
  }

  /** Attesa interrotta da un nuovo accodamento o da stop(). */
  private async idle(ms: number): Promise<void> {
    await new Promise<void>((r) => {
      const t = setTimeout(r, ms);
      this.wake = () => {
        clearTimeout(t);
        r();
      };
    });
    this.wake = null;
  }

  /** Rimette in coda un lavoro preso da questa istanza e non eseguito: il tentativo non conta. */
  private async release(job: LawImport): Promise<void> {
    await this.ds.query(
      `UPDATE law_imports SET stato = 'in_coda', tentativi = tentativi - 1, iniziato = NULL, esecutore = NULL
       WHERE id = $1 AND stato = 'in_corso' AND esecutore = $2`,
      [job.id, job.esecutore],
    );
  }

  private async claim(): Promise<LawImport | null> {
    // Lavoro di una replica caduta: torna in coda; se è caduta a ogni tentativo (l'atto la fa cadere) è un errore.
    await this.ds.query(
      `UPDATE law_imports SET esecutore = NULL,
         stato = CASE WHEN tentativi >= $2 THEN 'errore' ELSE 'in_coda' END,
         ultimo_errore = CASE WHEN tentativi >= $2 THEN 'lavoro interrotto a ogni tentativo' ELSE ultimo_errore END,
         finito = CASE WHEN tentativi >= $2 THEN now() END
       WHERE stato = 'in_corso' AND iniziato < now() - make_interval(mins => $1)`,
      [STALE_MINUTES, MAX_ATTEMPTS],
    );
    const res = (await this.ds.query(
      `UPDATE law_imports SET stato = 'in_corso', iniziato = now(), tentativi = tentativi + 1, esecutore = gen_random_uuid()
       WHERE id = (SELECT id FROM law_imports WHERE stato = 'in_coda'
         AND (tentativi = 0 OR iniziato <= now() - make_interval(secs => coalesce(($1::float8[])[tentativi], 0)))
         ORDER BY priorita, creato FOR UPDATE SKIP LOCKED LIMIT 1)
       RETURNING *`,
      [this.retryDelaysS],
    )) as [Row[], number] | Row[];
    const rows = (Array.isArray(res[0]) ? res[0] : res) as Row[];
    return rows[0] ? toJob(rows[0]) : null;
  }

  private async run(job: LawImport): Promise<void> {
    const handler = this.handlers.get(job.azione);
    try {
      if (!handler) throw new Error(`nessun gestore per «${job.azione}»`);
      const esito = await handler(job);
      await this.ds.query(
        `UPDATE law_imports SET stato = 'fatto', esito = $2, ultimo_errore = NULL, finito = now(), esecutore = NULL
         WHERE id = $1 AND esecutore = $3`,
        [job.id, esito, job.esecutore],
      );
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
      // 4xx del gateway (atto inesistente, input non valido) e azioni sconosciute: inutile riprovare.
      const final = !handler || (e instanceof HttpException && e.getStatus() < 500) || job.tentativi >= MAX_ATTEMPTS;
      // Codice HTTP nell'esito: chi aspetta il lavoro ripropone lo stesso errore (409, 404…).
      const status = e instanceof HttpException ? { status: e.getStatus() } : null;
      await this.ds.query(
        `UPDATE law_imports SET stato = $2::varchar, ultimo_errore = $3, esito = $4, esecutore = NULL,
           finito = CASE WHEN $2::varchar = 'errore' THEN now() END WHERE id = $1 AND esecutore = $5`,
        [job.id, final ? 'errore' : 'in_coda', msg, status, job.esecutore],
      );
      if (final) this.log.warn(`Normattiva ${job.azione} ${job.chiave}: ${msg}`);
    }
  }

  private async cleanup(): Promise<void> {
    if (Date.now() - this.lastCleanup < DAY_MS) return;
    this.lastCleanup = Date.now();
    await this.ds.query(`DELETE FROM law_imports WHERE stato = 'fatto' AND finito < now() - make_interval(days => $1)`, [KEEP_DONE_DAYS]);
  }
}
