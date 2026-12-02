import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type {
  ConversationDetail,
  ConversationDocumentInfo,
  ConversationMessage,
  ConversationSummary,
  Intervista,
} from '@attipa/shared-types';
import { ConversationDocument } from '../entities/conversation-document.entity.js';
import { ConversationMessageRow } from '../entities/conversation-message.entity.js';
import { Conversation } from '../entities/conversation.entity.js';
import { ContextSettingsService } from '../tools/context-settings.service.js';

export const MAX_PINNED = 20;

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Titolo iniziale: i tipi dei documenti uniti con « + ». */
export function initialTitle(intervista: Intervista): string {
  const names = intervista.documenti.map((d) => (d.tipo === 'altro' ? (d.tipoLibero?.trim() || 'Documento') : capitalize(d.tipo)));
  if (names.length) return names.join(' + ').slice(0, 200);
  return intervista.azione === 'parere' ? 'Parere' : 'Conversazione';
}

const summary = (c: Conversation): ConversationSummary => ({
  id: c.id,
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
  creato: m.creato.toISOString(),
});

/** Conversazioni salvate: ognuna la vede solo il proprietario (per gli altri, admin compreso, non esiste). */
@Injectable()
export class ConversationsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly settings: ContextSettingsService,
  ) {}

  private get repo() {
    return this.ds.getRepository(Conversation);
  }

  async list(owner: string): Promise<ConversationSummary[]> {
    const rows = await this.repo.find({ where: { proprietario: owner }, order: { fissata: 'DESC', ultimaAttivita: 'DESC' } });
    return rows.map(summary);
  }

  async create(owner: string, intervista: Intervista): Promise<ConversationDetail> {
    const clean: Intervista = {
      azione: intervista.azione,
      documenti: intervista.documenti.map((d) => (d.tipo === 'altro' && d.tipoLibero ? { tipo: d.tipo, tipoLibero: d.tipoLibero } : { tipo: d.tipo })),
    };
    const c = this.repo.create({ id: randomUUID(), proprietario: owner, titolo: initialTitle(clean), intervista: clean, ultimaAttivita: new Date() });
    await this.repo.insert(c);
    return this.get(owner, c.id);
  }

  async entity(owner: string, id: string): Promise<Conversation> {
    const c = await this.repo.findOneBy({ id, proprietario: owner });
    if (!c) throw new NotFoundException('conversazione non trovata');
    return c;
  }

  async get(owner: string, id: string): Promise<ConversationDetail> {
    const c = await this.entity(owner, id);
    const [messages, documents] = await Promise.all([
      this.ds.getRepository(ConversationMessageRow).find({ where: { conversazione: id }, order: { ordine: 'ASC' } }),
      this.ds.getRepository(ConversationDocument).find({ where: { conversazione: id }, order: { numero: 'ASC' } }),
    ]);
    return { ...summary(c), intervista: c.intervista, messaggi: messages.map(message), documenti: documents.map(documentInfo) };
  }

  async update(owner: string, id: string, p: { titolo?: string; fissata?: boolean }): Promise<ConversationSummary> {
    const c = await this.entity(owner, id);
    if (p.fissata === true && !c.fissata) {
      const pinned = await this.repo.countBy({ proprietario: owner, fissata: true });
      if (pinned >= MAX_PINNED) throw new ConflictException(`massimo ${MAX_PINNED} conversazioni fissate`);
    }
    if (p.titolo !== undefined) c.titolo = p.titolo.trim() || c.titolo;
    if (p.fissata !== undefined) c.fissata = p.fissata;
    await this.repo.update(c.id, { titolo: c.titolo, fissata: c.fissata });
    return summary(c);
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
