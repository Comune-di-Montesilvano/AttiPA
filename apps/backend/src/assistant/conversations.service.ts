import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CHAT_TITLE_PLACEHOLDER } from '@attipa/shared-types';
import type {
  ConversationDetail,
  ConversationDocumentInfo,
  ConversationMessage,
  ConversationSummary,
  Intervista,
  TipoConversazione,
} from '@attipa/shared-types';
import { ConversationDocument } from '../entities/conversation-document.entity.js';
import { ConversationMessageRow } from '../entities/conversation-message.entity.js';
import { ConversationQueueRow } from '../entities/conversation-queue.entity.js';
import { Conversation } from '../entities/conversation.entity.js';
import { ContextSettingsService } from '../tools/context-settings.service.js';
import { RunsService } from './runs.service.js';

export const MAX_PINNED = 20;

const TITLE_MAX = 60;

/** Al più `max` caratteri, tagliando all'ultimo spazio. */
function cutWords(s: string, max = TITLE_MAX): string {
  if (s.length <= max) return s;
  const i = s.slice(0, max + 1).lastIndexOf(' ');
  return (i > 0 ? s.slice(0, i) : s.slice(0, max)).trimEnd();
}

/** Titolo proposto dal modello, ripulito: prima riga, senza «Titolo:», virgolette, asterischi; '' se vuoto. */
export function cleanTitle(raw: string): string {
  // Ragionamento del modello: blocco chiuso tolto; non chiuso = nessun titolo.
  const visible = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/i, '');
  const line = visible.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
  const t = line
    .replace(/^[#*_\s]+/, '')
    .replace(/^(titolo|title)\s*:\s*/i, '')
    .replace(/^["'«“‘*_\s]+|["'»”’*_.\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cutWords(t);
}

/** Titolo di riserva: l'inizio della domanda. */
export function fallbackTitle(question: string): string {
  return cutWords(question.replace(/\s+/g, ' ').trim());
}

/** Intervista ripulita: `tipoLibero` solo per «altro». */
const cleanInterview = (i: Intervista): Intervista => ({
  azione: i.azione,
  documenti: i.documenti.map((d) => (d.tipo === 'altro' && d.tipoLibero ? { tipo: d.tipo, tipoLibero: d.tipoLibero } : { tipo: d.tipo })),
});

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Titolo iniziale: i tipi dei documenti uniti con « + ». */
export function initialTitle(intervista: Intervista): string {
  const names = intervista.documenti.map((d) => (d.tipo === 'altro' ? (d.tipoLibero?.trim() || 'Documento') : capitalize(d.tipo)));
  if (names.length) return names.join(' + ').slice(0, 200);
  return intervista.azione === 'parere' ? 'Parere' : 'Conversazione';
}

const summary = (c: Conversation): ConversationSummary => ({
  id: c.id,
  tipo: c.tipo,
  titolo: c.titolo,
  fissata: c.fissata,
  ultimaAttivita: c.ultimaAttivita.toISOString(),
});

export const documentInfo = (d: ConversationDocument): ConversationDocumentInfo => ({
  numero: d.numero,
  tipo: d.tipo,
  tipoLibero: d.tipoLibero,
  azione: d.azione,
  formato: d.formato,
  nomeFile: d.nomeFile,
  paragrafi: d.paragrafi.length,
  modifiche: d.registro.length,
  revisioneApprovata: d.revisioneApprovata,
});

const message = (m: ConversationMessageRow): ConversationMessage => ({
  id: m.id,
  ruolo: m.ruolo,
  contenuto: m.contenuto,
  steps: m.steps ?? [],
  modifiche: m.modifiche ?? [],
  uso: m.uso ?? [],
  giroId: m.giro ?? null,
  creato: m.creato.toISOString(),
});

/** Conversazioni salvate: ognuna la vede solo il proprietario (per gli altri, admin compreso, non esiste). */
@Injectable()
export class ConversationsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly settings: ContextSettingsService,
    private readonly runs: RunsService,
  ) {}

  private get repo() {
    return this.ds.getRepository(Conversation);
  }

  async list(owner: string, tipo?: TipoConversazione): Promise<ConversationSummary[]> {
    const rows = await this.repo.find({ where: { proprietario: owner, ...(tipo ? { tipo } : {}) }, order: { fissata: 'DESC', ultimaAttivita: 'DESC' } });
    return rows.map(summary);
  }

  async create(owner: string, intervista: Intervista): Promise<ConversationDetail> {
    const clean = cleanInterview(intervista);
    const c = this.repo.create({ id: randomUUID(), proprietario: owner, tipo: 'atto', titolo: initialTitle(clean), intervista: clean, ultimaAttivita: new Date() });
    await this.repo.insert(c);
    return this.get(owner, c.id);
  }

  /**
   * Chat classica: niente intervista; il titolo lo propone il modello dopo la prima risposta. Una sola chat mai
   * inviata per operatore (nessun messaggio, coda o documento; titolo provvisorio, non fissata): se c'è, si riapre
   * quella con il suo testo in scrittura.
   */
  async createChat(owner: string): Promise<ConversationDetail> {
    const [unsent] = (await this.ds.query(
      `SELECT c.id FROM conversations c
        WHERE c.proprietario = $1 AND c.tipo = 'chat' AND c.titolo = $2 AND NOT c.fissata
          AND NOT EXISTS (SELECT 1 FROM conversation_messages m WHERE m.conversazione = c.id)
          AND NOT EXISTS (SELECT 1 FROM conversation_queue q WHERE q.conversazione = c.id)
          AND NOT EXISTS (SELECT 1 FROM conversation_documents d WHERE d.conversazione = c.id)
        ORDER BY c.creata DESC LIMIT 1`,
      [owner, CHAT_TITLE_PLACEHOLDER],
    )) as { id: string }[];
    if (unsent) return this.get(owner, unsent.id);
    const c = this.repo.create({ id: randomUUID(), proprietario: owner, tipo: 'chat', titolo: CHAT_TITLE_PLACEHOLDER, intervista: null, ultimaAttivita: new Date() });
    await this.repo.insert(c);
    return this.get(owner, c.id);
  }

  /**
   * Una chat diventa un atto. I documenti già caricati (in ordine di numero) prendono tipo e attività dalle prime
   * voci dell'intervista; le altre voci sono documenti ancora da caricare.
   */
  async toAct(owner: string, id: string, intervista: Intervista): Promise<ConversationDetail> {
    const c = await this.entity(owner, id);
    if (c.tipo !== 'chat') throw new ConflictException('la conversazione è già un atto');
    if (c.inCorsoDal && c.inCorsoDal.getTime() > Date.now() - 15 * 60_000) {
      throw new ConflictException("l'assistente sta rispondendo: riprova a risposta finita");
    }
    const clean = cleanInterview(intervista);
    await this.ds.transaction(async (m) => {
      const docs = await m.getRepository(ConversationDocument).find({ where: { conversazione: c.id }, order: { numero: 'ASC' } });
      if (clean.documenti.length < docs.length) throw new BadRequestException('indica tutti i documenti già caricati');
      for (const [i, d] of docs.entries()) {
        const v = clean.documenti[i]!;
        await m.getRepository(ConversationDocument).update(d.id, { tipo: v.tipo, tipoLibero: v.tipoLibero ?? null, azione: clean.azione, revisioneApprovata: false });
      }
      await m.getRepository(Conversation).update(c.id, { tipo: 'atto', intervista: clean, titolo: initialTitle(clean), ultimaAttivita: new Date() });
    });
    return this.get(owner, c.id);
  }

  async entity(owner: string, id: string): Promise<Conversation> {
    const c = await this.repo.findOneBy({ id, proprietario: owner });
    if (!c) throw new NotFoundException('conversazione non trovata');
    return c;
  }

  async get(owner: string, id: string): Promise<ConversationDetail> {
    const c = await this.entity(owner, id);
    const [messages, documents, queue, giriFalliti] = await Promise.all([
      this.ds.getRepository(ConversationMessageRow).find({ where: { conversazione: id }, order: { ordine: 'ASC' } }),
      this.ds.getRepository(ConversationDocument).find({ where: { conversazione: id }, order: { numero: 'ASC' } }),
      this.ds.getRepository(ConversationQueueRow).find({ where: { conversazione: id }, order: { creato: 'ASC' } }),
      this.runs.failed(id),
    ]);
    return {
      ...summary(c),
      intervista: c.intervista,
      bozza: c.bozza ?? '',
      messaggi: messages.map(message),
      documenti: documents.map(documentInfo),
      coda: queue.map((q) => ({ id: q.id, testo: q.testo, creato: q.creato.toISOString() })),
      giriFalliti,
    };
  }

  /** Messaggio in scrittura: salvato com'è (non tocca l'ordine delle conversazioni). */
  async saveDraft(owner: string, id: string, testo: string): Promise<void> {
    const c = await this.entity(owner, id);
    await this.repo.update(c.id, { bozza: testo });
  }

  async update(owner: string, id: string, p: { titolo?: string; fissata?: boolean }): Promise<ConversationSummary> {
    const c = await this.entity(owner, id);
    if (p.fissata === true && !c.fissata) {
      const pinned = await this.repo.countBy({ proprietario: owner, fissata: true });
      if (pinned >= MAX_PINNED) throw new ConflictException(`massimo ${MAX_PINNED} conversazioni fissate`);
    }
    // Solo i campi indicati: fissare non riscrive un titolo che il modello sta dando in quel momento.
    const changes: Partial<Pick<Conversation, 'titolo' | 'fissata'>> = {};
    if (p.titolo !== undefined && p.titolo.trim()) changes.titolo = p.titolo.trim();
    if (p.fissata !== undefined) changes.fissata = p.fissata;
    if (Object.keys(changes).length) await this.repo.update(c.id, changes);
    return summary(await this.entity(owner, id));
  }

  async remove(owner: string, id: string): Promise<void> {
    await this.entity(owner, id);
    await this.repo.delete({ id, proprietario: owner });
  }

  async touch(id: string): Promise<void> {
    await this.repo.update(id, { ultimaAttivita: new Date() });
  }

  /** Cancella le conversazioni non fissate senza attività da più dei mesi di conservazione. */
  async purge(now: Date = new Date()): Promise<number> {
    const { mesi } = await this.settings.retention();
    const res = await this.repo
      .createQueryBuilder()
      .delete()
      .where('fissata = false')
      .andWhere('ultima_attivita < (:now::timestamptz - make_interval(months => :mesi))', { now: now.toISOString(), mesi })
      .execute();
    return res.affected ?? 0;
  }
}
