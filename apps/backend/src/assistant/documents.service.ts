import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type {
  AssistantStep,
  AttivitaAtto,
  ContextProfile,
  ConversationDocumentInfo,
  DocumentChange,
  RtfEdit,
  RtfParagraph,
  TipoAtto,
} from '@attipa/shared-types';
import type { ToolDefinition } from '../llm/llm.types.js';
import { ConversationDocument, type DocumentLogEntry } from '../entities/conversation-document.entity.js';
import { ConversationMessageRow } from '../entities/conversation-message.entity.js';
import { Conversation } from '../entities/conversation.entity.js';
import { DocgenClient, extensionOf } from '../norme/docgen.client.js';
import type { ToolOutcome } from '../tools/tinn-tools.service.js';
import { ConversationsService, documentInfo } from './conversations.service.js';
import {
  DOCUMENT_TOOLS,
  DOCUMENTO_CERCA,
  DOCUMENTO_ELENCO,
  DOCUMENTO_LEGGI,
  EDIT_TOOLS,
  MAX_EDIT_TEXT,
  intArg,
  listForModel,
  readForModel,
  searchForModel,
  textArg,
} from './document-tools.js';
import { applyBlocks, joinBlocks, splitBlocks } from './markdown-blocks.js';

export const MAX_DOCUMENTS = 5;
const FORMATS = 'formato non ammesso: RTF, DOCX o PDF';

export interface UploadedFileLike {
  name: string;
  data: Buffer;
}

export type DocumentToolOutcome = ToolOutcome & { change?: DocumentChange };

export interface DocumentToolset {
  definitions: ToolDefinition[];
  run(name: string, args: Record<string, unknown>, profile: ContextProfile): Promise<DocumentToolOutcome>;
}

/** Contenuto di partenza di un documento dal file caricato (o bozza vuota). */
interface Loaded {
  formato: 'rtf' | 'markdown';
  originale: Buffer;
  corrente: Buffer | null;
  markdown: string | null;
  paragrafi: RtfParagraph[];
}

const blocksToParagraphs = (blocks: string[]): RtfParagraph[] => blocks.map((testo, i) => ({ n: i + 1, testo, modificabile: true }));

/**
 * Documenti di una conversazione: modelli RTF dell'operatore (modificati a paragrafi da docgen, il resto del
 * file resta com'è) o bozze in Markdown. Ogni modifica va nel registro e si può annullare.
 */
/** Strumenti che non modificano i documenti: gli unici offerti nella chat. */
const READ_TOOLS = ['documento_elenco', 'documento_leggi', 'documento_cerca'];

@Injectable()
export class DocumentsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly conversations: ConversationsService,
    private readonly docgen: DocgenClient,
  ) {}

  private get repo() {
    return this.ds.getRepository(ConversationDocument);
  }

  private async load(file: UploadedFileLike | undefined): Promise<Loaded> {
    if (!file) return { formato: 'markdown', originale: Buffer.alloc(0), corrente: null, markdown: '', paragrafi: [] };
    const ext = extensionOf(file.name);
    if (ext === '.rtf' || ext === '.docx') {
      const rtf = ext === '.rtf' ? file.data : await this.docgen.convertToRtf(file);
      const paragrafi = await this.docgen.rtfParagraphs(rtf);
      return { formato: 'rtf', originale: rtf, corrente: rtf, markdown: null, paragrafi };
    }
    if (ext === '.pdf') {
      const { markdown } = await this.docgen.markdown(file);
      const blocks = splitBlocks(markdown);
      const md = joinBlocks(blocks);
      return { formato: 'markdown', originale: Buffer.from(md, 'utf8'), corrente: null, markdown: md, paragrafi: blocksToParagraphs(blocks) };
    }
    throw new BadRequestException(FORMATS);
  }

  /** Documento con i byte (originale e corrente); 404 se la conversazione non è dell'operatore o il numero non esiste. */
  private async document(conversazione: string, numero: number): Promise<ConversationDocument> {
    const d = await this.repo
      .createQueryBuilder('d')
      .addSelect(['d.originale', 'd.corrente'])
      .where('d.conversazione = :conversazione AND d.numero = :numero', { conversazione, numero })
      .getOne();
    if (!d) throw new NotFoundException('documento non trovato');
    return d;
  }

  async add(
    owner: string,
    convId: string,
    p: { tipo: TipoAtto; tipoLibero?: string; azione: AttivitaAtto; file?: UploadedFileLike },
  ): Promise<ConversationDocumentInfo> {
    const conv = await this.conversations.entity(owner, convId);
    // Nella chat gli allegati sono solo contesto: sempre in sola lettura.
    if (conv.tipo === 'chat') p = { ...p, azione: 'parere' };
    if (p.azione !== 'scrivere' && !p.file) throw new BadRequestException(`per ${p.azione === 'parere' ? 'il parere' : 'la revisione'} serve il file del documento`);
    if (p.file && !['.rtf', '.docx', '.pdf'].includes(extensionOf(p.file.name))) throw new BadRequestException(FORMATS);
    if ((await this.repo.countBy({ conversazione: conv.id })) >= MAX_DOCUMENTS) {
      throw new ConflictException(`massimo ${MAX_DOCUMENTS} documenti per conversazione`);
    }
    const loaded = await this.load(p.file);
    // UPDATE … RETURNING: TypeORM su Postgres restituisce [righe, conteggio].
    const res = (await this.ds.query(`UPDATE conversations SET documenti_creati = documenti_creati + 1 WHERE id = $1 RETURNING documenti_creati`, [
      conv.id,
    ])) as unknown[];
    const rows = (Array.isArray(res[0]) ? res[0] : res) as { documenti_creati: number }[];
    const numero = Number(rows[0]!.documenti_creati);
    const d = this.repo.create({
      id: randomUUID(),
      conversazione: conv.id,
      numero,
      tipo: p.tipo,
      tipoLibero: p.tipo === 'altro' ? (p.tipoLibero?.trim() || null) : null,
      azione: p.azione,
      nomeFile: p.file ? p.file.name.slice(0, 200) : null,
      registro: [],
      revisioneApprovata: false,
      ...loaded,
    });
    await this.repo.insert(d);
    await this.conversations.touch(conv.id);
    return documentInfo(d);
  }

  async replace(owner: string, convId: string, numero: number, file: UploadedFileLike | undefined): Promise<ConversationDocumentInfo> {
    const conv = await this.conversations.entity(owner, convId);
    await this.notAnswering(conv.id);
    const d = await this.document(conv.id, numero);
    if (!file) throw new BadRequestException('manca il file');
    const loaded = await this.load(file);
    Object.assign(d, loaded, { nomeFile: file.name.slice(0, 200), registro: [], revisioneApprovata: false });
    await this.repo.save(d);
    await this.conversations.touch(conv.id);
    return documentInfo(d);
  }

  async remove(owner: string, convId: string, numero: number): Promise<void> {
    const conv = await this.conversations.entity(owner, convId);
    await this.notAnswering(conv.id);
    await this.document(conv.id, numero);
    await this.repo.delete({ conversazione: conv.id, numero });
  }

  /** Toglie l'ultima modifica: il documento è ricostruito dall'originale con le voci rimaste. */
  async undo(owner: string, convId: string, numero: number): Promise<ConversationDocumentInfo> {
    const conv = await this.conversations.entity(owner, convId);
    await this.notAnswering(conv.id);
    const d = await this.document(conv.id, numero);
    if (!d.registro.length) throw new ConflictException('nessuna modifica da annullare');
    const registro = d.registro.slice(0, -1);
    const edits: RtfEdit[] = registro.map(({ op, n, testo }) => ({ op, n, ...(testo !== undefined ? { testo } : {}) }));
    if (d.formato === 'rtf') {
      const original = d.originale ?? Buffer.alloc(0);
      if (edits.length) {
        const res = await this.docgen.rtfApply(original, edits);
        d.corrente = res.rtf;
        d.paragrafi = res.paragraphs;
      } else {
        d.corrente = original;
        d.paragrafi = await this.docgen.rtfParagraphs(original);
      }
    } else {
      const blocks = edits.reduce((b, e) => applyBlocks(b, e), splitBlocks((d.originale ?? Buffer.alloc(0)).toString('utf8')));
      d.markdown = joinBlocks(blocks);
      d.paragrafi = blocksToParagraphs(blocks);
    }
    d.registro = registro;
    await this.repo.save(d);
    await this.conversations.touch(conv.id);
    return documentInfo(d);
  }

  /** L'operatore approva le correzioni proposte: da qui l'assistente può modificare il documento in revisione. */
  async approve(owner: string, convId: string, numero: number): Promise<ConversationDocumentInfo> {
    const conv = await this.conversations.entity(owner, convId);
    const d = await this.document(conv.id, numero);
    if (d.azione !== 'revisionare') throw new ConflictException('solo i documenti in revisione si approvano');
    d.revisioneApprovata = true;
    await this.repo.update(d.id, { revisioneApprovata: true });
    return documentInfo(d);
  }

  /** RTF corrente (o bozza convertita); il nome non è mai quello caricato. */
  async download(owner: string, convId: string, numero: number): Promise<{ name: string; data: Buffer }> {
    const conv = await this.conversations.entity(owner, convId);
    const d = await this.document(conv.id, numero);
    const data = d.formato === 'rtf' ? (d.corrente ?? Buffer.alloc(0)) : await this.docgen.markdownToRtf(d.markdown ?? '');
    return { name: `${d.tipo}-${d.numero}.rtf`, data };
  }

  /** RTF semplice di una risposta dell'assistente (es. un parere). */
  async messageRtf(owner: string, convId: string, messageId: string): Promise<Buffer> {
    const conv = await this.conversations.entity(owner, convId);
    const m = await this.ds.getRepository(ConversationMessageRow).findOneBy({ id: messageId, conversazione: conv.id, ruolo: 'assistant' });
    if (!m) throw new NotFoundException('messaggio non trovato');
    return this.docgen.markdownToRtf(m.contenuto);
  }

  /**
   * Strumenti documento_* per una conversazione: quelli di modifica solo se un documento si può modificare (bozza da
   * scrivere o revisione approvata), mai nella chat. Ogni chiamata rilegge lo stato dal DB.
   */
  async tools(conv: Conversation): Promise<DocumentToolset> {
    const docs = conv.tipo === 'chat' ? [] : await this.repo.find({ where: { conversazione: conv.id } });
    const editable = docs.some((d) => d.azione === 'scrivere' || (d.azione === 'revisionare' && d.revisioneApprovata));
    const definitions = editable ? DOCUMENT_TOOLS : DOCUMENT_TOOLS.filter((d) => READ_TOOLS.includes(d.name));
    return { definitions, run: (name, args, profile) => this.run(conv, name, args, profile) };
  }

  /** Annulla, sostituisci e togli aspettano la fine della risposta (stesso lucchetto dell'invio, 15 minuti). */
  private async notAnswering(convId: string): Promise<void> {
    const [row] = (await this.ds.query(
      `SELECT 1 FROM conversations WHERE id = $1 AND in_corso_dal > now() - interval '15 minutes'`,
      [convId],
    )) as unknown[];
    if (row) throw new ConflictException("l'assistente sta rispondendo: riprova a risposta finita");
  }

  private async run(conv: Conversation, name: string, args: Record<string, unknown>, profile: ContextProfile): Promise<DocumentToolOutcome> {
    const step: AssistantStep = { tool: name, params: args };
    try {
      const docs = await this.repo.find({ where: { conversazione: conv.id }, order: { numero: 'ASC' } });
      const pick = (): ConversationDocument => {
        const n = intArg(args, 'doc', { required: docs.length !== 1, min: 1 }) ?? docs[0]!.numero;
        const d = docs.find((x) => x.numero === n);
        if (!d) throw new Error(`documento ${n} inesistente: ${docs.length ? `ci sono ${docs.map((x) => x.numero).join(', ')}` : 'nessun documento'}`);
        return d;
      };
      step.rows = 1;
      if (name === DOCUMENTO_ELENCO) return { text: listForModel(docs), step };
      if (name === DOCUMENTO_LEGGI) {
        const d = pick();
        return { text: readForModel(d, profile, intArg(args, 'dal', { required: false, min: 1 }), intArg(args, 'al', { required: false, min: 1 })), step };
      }
      if (name === DOCUMENTO_CERCA) {
        const testo = textArg(args, 'testo', 200);
        if (!testo.trim()) throw new Error('parametro testo: vuoto');
        const scope = args['doc'] !== undefined ? [pick()] : docs;
        return { text: searchForModel(scope, testo), step };
      }
      const op = EDIT_TOOLS[name];
      if (!op) throw new Error(`strumento inesistente: ${name}`);
      const meta = pick();
      if (meta.azione === 'parere') throw new Error('documento in sola lettura (parere)');
      if (meta.azione === 'revisionare' && !meta.revisioneApprovata) {
        throw new Error("correzioni non ancora approvate dall'operatore: elenca le osservazioni");
      }
      const n = intArg(args, 'n', { required: true, min: 0 })!;
      const edit: RtfEdit = op === 'elimina' ? { op, n } : { op, n, testo: textArg(args, 'testo', MAX_EDIT_TEXT) };
      const change = await this.edit(conv, meta.numero, edit);
      return { text: JSON.stringify({ esito: 'ok', documento: change.documento, paragrafo: change.n, testo: change.dopo }), step, change };
    } catch (e) {
      step.error = e instanceof HttpException || e instanceof Error ? e.message : String(e);
      delete step.rows;
      return { text: JSON.stringify({ error: step.error }), step };
    }
  }

  private async edit(conv: Conversation, numero: number, edit: RtfEdit): Promise<DocumentChange> {
    const d = await this.document(conv.id, numero);
    const prima = edit.op === 'inserisci_dopo' ? '' : (d.paragrafi[edit.n - 1]?.testo ?? '');
    if (d.formato === 'rtf') {
      const res = await this.docgen.rtfApply(d.corrente ?? Buffer.alloc(0), [edit]);
      d.corrente = res.rtf;
      d.paragrafi = res.paragraphs;
    } else {
      const blocks = applyBlocks(splitBlocks(d.markdown ?? ''), edit);
      d.markdown = joinBlocks(blocks);
      d.paragrafi = blocksToParagraphs(blocks);
    }
    const at = edit.op === 'sostituisci' ? edit.n : edit.op === 'inserisci_dopo' ? edit.n + 1 : edit.n;
    const dopo = edit.op === 'elimina' ? '' : (d.paragrafi[at - 1]?.testo ?? '');
    const entry: DocumentLogEntry = { ...edit, prima, dopo, quando: new Date().toISOString() };
    d.registro = [...d.registro, entry];
    await this.repo.save(d);
    await this.conversations.touch(conv.id);
    return { documento: d.numero, op: edit.op, n: at, prima, dopo };
  }
}
