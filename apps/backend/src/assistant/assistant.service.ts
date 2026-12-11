import { ConflictException, HttpException, Injectable, Logger, NotFoundException, ServiceUnavailableException, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, In, MoreThan } from 'typeorm';
import { CHAT_TITLE_PLACEHOLDER, type AssistantMessage, type AssistantRun, type QueuedMessage, type AssistantStreamEvent, type AssistantStep, type ConversationMessage, type DocumentChange, type LlmCallInfo, type PromptMessage, type PromptSnapshot } from '@attipa/shared-types';
import { LlmService } from '../llm/llm.service.js';
import { LlmAbortedError, LlmError, type ChatMessage, type ChatRequest, type ChatResult, type ToolDefinition } from '../llm/llm.types.js';
import { ConversationDocument } from '../entities/conversation-document.entity.js';
import { ConversationMessageRow } from '../entities/conversation-message.entity.js';
import { ConversationQueueRow } from '../entities/conversation-queue.entity.js';
import { Conversation } from '../entities/conversation.entity.js';
import { ContextSettingsService } from '../tools/context-settings.service.js';
import { ToolsService } from '../tools/tools.service.js';
import { EDIT_TOOLS } from './document-tools.js';
import { TITLE_PROMPT, attachmentLines, interviewLines, systemPrompt } from './assistant.prompt.js';
import { ConversationsService, cleanTitle, documentInfo, fallbackTitle } from './conversations.service.js';
import { DocumentsService, type DocumentToolset } from './documents.service.js';
import { historyWindow } from './history.js';
import { RunsService, type RunHandle } from './runs.service.js';

const BUSY = "l'assistente sta già rispondendo in questa conversazione";
const SUMMARY_MAX = 1500;
const SUMMARY_PROMPT =
  'Riassumi in al più 1.500 caratteri i fatti utili alla pratica (dati, decisioni, documenti). Solo il riassunto, in italiano.';

export interface ChatOptions {
  /** Contesto della conversazione (intervista o allegati, riassunto): messaggio a parte dopo il prompt di sistema. */
  context?: string;
  /** Strumenti documento_* della conversazione. */
  documents?: DocumentToolset | null;
  /** Conversazione di tipo atto. */
  atto?: boolean;
  /** Documenti modificabili (scrivere/revisionare): le modifiche si fanno nei passi, che allora ragionano. */
  edits?: boolean;
  /** Eventi per la risposta in streaming: passi, frammenti di testo, «ricomincia» quando la bozza si riscrive. */
  onEvent?: (e: AssistantStreamEvent) => void;
  /** Una modifica a un documento è stata applicata (anche se poi il giro fallisce). */
  onChange?: () => void;
  /** Interruzione dell'operatore: si ferma la chiamata in corso e non partono altri passi. */
  signal?: AbortSignal;
}

/** Caratteri dei risultati degli strumenti mandati in una richiesta al modello. */
export const TOOL_RESULTS_BUDGET = 120_000;
const TRIMMED_HEAD = 800;
const TRIMMED_NOTE = '… [risultato accorciato: richiama lo strumento con filtri più stretti]';

/** Testo della risposta senza tool call scritte come testo (`<tool_call>…`), che alcuni server lasciano nel contenuto. */
const visible = (content: string) => content.replace(/<tool_call>[\s\S]*?(?:<\/tool_call>|$)/g, '').trim();

/**
 * Revisione critica della bozza nel contesto a fuoco: le affermazioni si mettono in discussione sui risultati degli
 * strumenti (che restano usabili per verificare), poi si risponde, possibilmente più brevi.
 */
const REVIEW: ChatMessage = {
  role: 'user',
  content: [
    "Revisione della bozza qui sopra, prima di rispondere all'operatore.",
    '1. Elenca tra te ogni affermazione: cifre, capitoli, date, norme, conclusioni.',
    "2. Per ognuna: è nei risultati degli strumenti o nei messaggi dell'operatore? Se no, verificala con uno strumento o toglila.",
    "   Una ricerca filtrata o tagliata non prova che qualcosa manchi. Una norma non letta con norme_articolo non si giudica.",
    '3. Togli ciò che non serve alla domanda: meglio poco e giusto.',
    "Poi scrivi solo la risposta finale per l'operatore, senza parlare della revisione.",
  ].join('\n'),
};

const EDITS_DONE = 'Modifiche già applicate: in revisione i documenti sono in sola lettura.';
const REVIEW_EDITS: ChatMessage = {
  role: 'user',
  content: `${REVIEW.content}\nLe modifiche ai documenti sono già applicate: non ripeterle, correggi solo il testo della risposta.`,
};

const ANSWER_NOW: ChatMessage = { role: 'user', content: 'Rispondi ora con i dati già raccolti, senza altri strumenti.' };

/** Risultati da non accorciare: il modello ci lavora sopra (riscrive paragrafi, cita articoli). */
const KEEP_WHOLE = new Set(['documento_leggi', 'norme_articolo']);

/**
 * Risultati degli strumenti entro il budget: quelli prima di `keepFrom` (passi già fatti) si accorciano, prima i
 * Tinn poi gli altri, dal più vecchio; quelli del passo corrente, i documenti letti e gli articoli restano interi.
 * Numero, ordine e id dei messaggi invariati.
 */
export function trimToolResults(messages: ChatMessage[], keepFrom: number, budget = TOOL_RESULTS_BUDGET): ChatMessage[] {
  const out = messages.map((m) => ({ ...m }));
  const names = new Map<string, string>();
  for (const m of out) if (m.role === 'assistant') for (const c of m.toolCalls ?? []) names.set(c.id, c.name);
  let total = out.reduce((n, m) => n + (m.role === 'tool' ? m.content.length : 0), 0);
  const candidates = out
    .map((m, i) => ({ m, i, name: m.role === 'tool' ? (names.get(m.toolCallId) ?? '') : '' }))
    .filter(({ m, i, name }) => i < keepFrom && m.role === 'tool' && !KEEP_WHOLE.has(name))
    .sort((a, b) => Number(!a.name.startsWith('tinn_')) - Number(!b.name.startsWith('tinn_')) || a.i - b.i);
  for (const { m } of candidates) {
    if (total <= budget) break;
    if (m.content.length <= TRIMMED_HEAD + TRIMMED_NOTE.length) continue;
    const short = m.content.slice(0, TRIMMED_HEAD) + TRIMMED_NOTE;
    total -= m.content.length - short.length;
    m.content = short;
  }
  return out;
}

/**
 * Storia compressa (stile telegrafico): le risposte vecchie dell'assistente perdono la formattazione che non porta
 * contenuto (grassetto, emoji, separatori di tabella, righe vuote). Messaggi dell'operatore e ultima risposta intatti.
 * Deterministica: lo stesso messaggio si comprime sempre uguale (inizio delle richieste stabile tra i giri).
 */
/** Riga separatrice di tabella (`|---|:--:|`) o linea orizzontale (`---`): nessun contenuto. */
const SEPARATOR = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

export function compressHistory(history: AssistantMessage[]): AssistantMessage[] {
  const lastAssistant = history.map((m) => m.role).lastIndexOf('assistant');
  return history.map((m, i) =>
    m.role !== 'assistant' || i === lastAssistant
      ? m
      : {
          ...m,
          content: m.content
            .replace(/\*\*/g, '')
            .replace(/[\u{2705}\u{2714}\u{2713}\u{2611}]\u{FE0F}?/gu, 'sì')
            .replace(/[\u{274C}\u{2717}\u{2718}\u{2612}]\u{FE0F}?/gu, 'no')
            .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]\u{FE0F}?/gu, '')
            .split('\n')
            .map((l) => l.replace(/[ \t]+$/, '').replace(/(\S) {2,}/g, '$1 '))
            .filter((l) => l.trim() !== '' && !SEPARATOR.test(l))
            .join('\n'),
        },
  );
}

/** Famiglia di uno strumento: prefisso prima di «_» (normattiva conta come norme). */
/** Distanza di modifica (Levenshtein) tra due nomi. */
function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = cur;
  }
  return prev[b.length]!;
}

/** Errore per uno strumento non offerto, con il nome offerto più vicino se è un refuso (al più 3 caratteri). */
export function unknownToolError(name: string, offered: string[]): string {
  const best = offered.map((o) => ({ o, d: editDistance(name, o) })).sort((x, y) => x.d - y.d)[0];
  return `strumento inesistente: ${name}${best && best.d <= 3 ? `. Forse: ${best.o}` : ''}`;
}

export const ASK_OPERATOR = 'chiedi_operatore';

/** Domande all'operatore: chiude il giro e mostra le domande (dato mancante o richiesta con più letture). */
const ASK_OPERATOR_TOOL: ToolDefinition = {
  name: ASK_OPERATOR,
  description:
    "Domande all'operatore quando manca un dato necessario o la richiesta ha più letture (anno, decorrenza, oggetto, capitolo, " +
    'settore, importo). Chiude il giro: le altre chiamate dello stesso passo non partono. Prima chiamata, non dopo aver cercato tutte le ipotesi.',
  parameters: {
    type: 'object',
    properties: {
      domande: { type: 'array', items: { type: 'string' }, description: 'Domande brevi, una per dato.' },
      verificato: {
        type: 'string',
        description:
          "Quanto già verificato con gli strumenti che serve all'operatore per rispondere (cifre, vincoli, note_ente citate); vuoto se non hai cercato.",
      },
    },
    required: ['domande'],
  },
};

/** Testo della risposta da `chiedi_operatore`: quanto verificato, poi le domande numerate. */
export function askOperatorReply(args: Record<string, unknown>): string {
  const raw = args.domande;
  const domande = (Array.isArray(raw) ? raw : [raw]).map((d) => (typeof d === 'string' ? d.trim() : '')).filter(Boolean);
  const verificato = typeof args.verificato === 'string' ? args.verificato.trim() : '';
  const list = (domande.length ? domande : ['Mi servono altri dati per proseguire: quali?']).map((d, i) => `${i + 1}. ${d}`).join('\n');
  return [verificato, `**Prima di proseguire:**\n${list}`].filter(Boolean).join('\n\n');
}

const READ_DOCUMENT = new Set(['documento_elenco', 'documento_leggi', 'documento_cerca']);

const family = (tool: string) => {
  const f = tool.split('_')[0]!;
  return f === 'normattiva' ? 'norme' : f;
};

/**
 * La risposta finale merita il ragionamento: atto, norme o fonti (interpretazione) o dati da più
 * famiglie di strumenti. Una semplice ricerca Tinn resta veloce.
 */
export function needsReasoning(o: { atto: boolean; tools: string[] }): boolean {
  if (o.atto) return true;
  // Leggere gli allegati (documento_elenco/leggi/cerca) non conta: è il lavoro di base di un giro con un allegato.
  const families = new Set(o.tools.filter((t) => !READ_DOCUMENT.has(t)).map(family));
  return families.has('norme') || families.has('fonti') || families.size >= 2;
}

export interface ChatOutcome {
  reply: string;
  steps: AssistantStep[];
  modifiche: DocumentChange[];
  uso: LlmCallInfo[];
}

/** Richiesta al modello in forma leggibile (debug: salvata nel giro solo con LLM_SAVE_PROMPTS). */
export function promptSnapshot(req: ChatRequest): PromptSnapshot {
  return {
    messaggi: req.messages.map((m): PromptMessage => {
      if (m.role === 'assistant' && m.toolCalls?.length)
        return { ruolo: 'assistant', testo: m.content, chiamate: m.toolCalls.map((c) => ({ nome: c.name, parametri: c.arguments })) };
      return { ruolo: m.role, testo: m.content };
    }),
    strumenti: (req.tools ?? []).map((t) => t.name),
    ragionamento: req.thinking ?? null,
    toolChoice: req.toolChoice ?? null,
  };
}

/** Risposta salvata quando l'operatore interrompe. */
export const INTERRUPTED = "Risposta interrotta dall'operatore.";

@Injectable()
export class AssistantService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AssistantService.name);
  /** Conversazioni con un riassunto in corso (in questo processo). */
  private readonly summarizing = new Set<string>();
  /** Giri in corso (in questo processo), per interromperli. */
  private readonly running = new Map<string, AbortController>();
  /** Conversazioni fermate con «Interrompi»: alla fine del giro la coda non parte. */
  private readonly noDrain = new Set<string>();

  constructor(
    private readonly llm: LlmService,
    private readonly tools: ToolsService,
    private readonly settings: ContextSettingsService,
    private readonly conversations: ConversationsService,
    private readonly documents: DocumentsService,
    private readonly runs: RunsService,
    @InjectDataSource() private readonly ds: DataSource,
  ) {}

  /**
   * Messaggio dell'operatore in una sua conversazione: salvato, mandato al modello con la storia recente (i più
   * vecchi riassunti), risposta salvata. Un solo invio alla volta per conversazione; finito il giro parte la coda.
   */
  async send(
    owner: string,
    convId: string,
    text: string,
    now: Date = new Date(),
    onEvent?: (e: AssistantStreamEvent) => void,
  ): Promise<ConversationMessage> {
    const conv = await this.conversations.entity(owner, convId);
    if (!(await this.lock(conv.id))) throw new ConflictException(BUSY);
    let ok = false;
    try {
      const m = await this.turn(conv, owner, text, now, onEvent);
      ok = true;
      return m;
    } finally {
      // Riuscito con messaggi in attesa: la coda parte tenendo il lucchetto (nessun invio si infila prima).
      const waiting = ok && (await this.ds.getRepository(ConversationQueueRow).exists({ where: { conversazione: conv.id } }).catch(() => false));
      if (waiting) void this.continueQueue(conv.id);
      else {
        this.noDrain.delete(conv.id);
        await this.unlock(conv.id);
        // Messaggio arrivato mentre si liberava (la sua partenza ha trovato il lucchetto): parte ora.
        if (ok) void this.drain(conv.id);
      }
    }
  }

  private async unlock(convId: string): Promise<void> {
    await this.ds.query('UPDATE conversations SET in_corso_dal = NULL WHERE id = $1', [convId]);
  }

  /** Lucchetto della conversazione: un invio rimasto appeso (processo caduto) scade dopo 15 minuti. */
  private async lock(convId: string): Promise<boolean> {
    const locked = (await this.ds.query(
      `UPDATE conversations SET in_corso_dal = now() WHERE id = $1 AND (in_corso_dal IS NULL OR in_corso_dal < now() - interval '15 minutes') RETURNING id`,
      [convId],
    )) as unknown[];
    const rows = Array.isArray(locked[0]) ? (locked[0] as unknown[]) : locked;
    return rows.length > 0;
  }

  /** Un giro con il lucchetto già preso: domanda, modello, risposta; tutto registrato nel giro. */
  private async turn(
    conv: Conversation,
    owner: string,
    text: string,
    now: Date,
    onEvent?: (e: AssistantStreamEvent) => void,
    track?: { questionKept: boolean },
  ): Promise<ConversationMessage> {
    const abort = new AbortController();
    this.running.set(conv.id, abort);
    let handle: RunHandle | null = null;
    let replySaved = false;
    // Approvazioni valide per questo giro: quelle date durante la risposta restano per il giro dopo.
    let approved: string[] = [];
    // Domanda senza risposta (modello caduto, errore): tolta, l'interfaccia la rimette nel campo per il reinvio.
    let unanswered: string | null = null;
    try {
      const repo = this.ds.getRepository(ConversationMessageRow);
      handle = await this.runs.start(conv.id, text);
      const run = handle;
      const emit = (e: AssistantStreamEvent) => {
        run.publish(e);
        if (e.tipo !== 'prompt') onEvent?.(e);
      };
      const last = await repo.findOne({ where: { conversazione: conv.id }, order: { ordine: 'DESC' } });
      const ordine = (last?.ordine ?? 0) + 1;
      unanswered = randomUUID();
      await repo.insert({ id: unanswered, conversazione: conv.id, ordine, ruolo: 'user', contenuto: text, creato: now });

      const profile = await this.settings.profile();
      const open = await repo.find({ where: { conversazione: conv.id, ordine: MoreThan(conv.riassuntoFinoA) }, order: { ordine: 'ASC' } });
      // Storia oltre il limite: questo giro la manda intera (il server l'ha già letta nel giro prima), il riassunto si
      // fa dopo la risposta, in background, e vale dal giro successivo.
      // Se la storia precedente (senza il messaggio appena arrivato, che può essere un lungo incolla) supera il doppio
      // del limite, i riassunti sono falliti: solo i recenti, così la storia non cresce senza fine.
      const { toSummarize, recent } = historyWindow(open, conv.riassuntoFinoA, profile.historyChars);
      const previousChars = open.reduce((n, m) => n + m.contenuto.length, 0) - text.length;
      const history = toSummarize.length && previousChars > 2 * profile.historyChars ? recent : open;

      const docs = await this.ds.getRepository(ConversationDocument).find({ where: { conversazione: conv.id }, order: { numero: 'ASC' } });
      approved = docs.filter((d) => d.revisioneApprovata).map((d) => d.id);
      const infos = docs.map(documentInfo);
      const context = [conv.tipo === 'chat' ? attachmentLines(infos) : interviewLines(conv.titolo, infos), conv.riassunto ? `Riassunto della conversazione: ${conv.riassunto}` : '']
        .filter(Boolean)
        .join('\n\n');
      const out = await this.chat(
        history.map((m) => ({ role: m.ruolo, content: m.contenuto })),
        owner,
        now,
        {
          context,
          documents: docs.length ? await this.documents.tools(conv) : null,
          atto: conv.tipo === 'atto',
          edits: conv.tipo === 'atto' && docs.some((d) => d.azione !== 'parere'),
          onEvent: emit,
          // Documento già modificato: la domanda resta, spiega la modifica (un reinvio la ripeterebbe).
          onChange: () => (unanswered = null),
          signal: abort.signal,
        },
      );

      const reply = this.ds.getRepository(ConversationMessageRow).create({
        id: randomUUID(),
        conversazione: conv.id,
        ordine: ordine + 1,
        ruolo: 'assistant',
        contenuto: out.reply,
        steps: out.steps,
        modifiche: out.modifiche,
        uso: out.uso,
        giro: handle.id,
      });
      await repo.save(reply);
      unanswered = null;
      replySaved = true;
      // Da qui la risposta c'è: un errore di contorno non deve far fallire il giro (né farlo rimandare dalla coda).
      const soft = (what: string) => (e: unknown) => this.logger.warn(`${what} non riuscito dopo la risposta (${e instanceof Error ? e.name : 'errore'})`);
      // Titolo in background: la risposta non aspetta una seconda generazione. Ritenta finché è quello provvisorio
      // (un primo invio fallito non lascia la chat senza nome).
      if (conv.tipo === 'chat' && conv.titolo === CHAT_TITLE_PLACEHOLDER) void this.nameChat(conv.id).catch(() => undefined);
      if (toSummarize.length) void this.summarizeLater(conv.id, conv.riassunto, conv.riassuntoFinoA, toSummarize);
      await this.conversations.touch(conv.id).catch(soft('Aggiornamento dell\'ultima attività'));
      const saved = (await repo.findOneBy({ id: reply.id }).catch(() => null)) ?? reply;
      const result: ConversationMessage = {
        id: saved.id,
        ruolo: 'assistant',
        contenuto: saved.contenuto,
        steps: saved.steps ?? [],
        modifiche: saved.modifiche ?? [],
        uso: saved.uso ?? [],
        giroId: handle.id,
        creato: (saved.creato ?? now).toISOString(),
      };
      await handle.finish(abort.signal.aborted ? 'interrotto' : 'finito', { messaggio: result }).catch(soft('Salvataggio del giro'));
      return result;
    } catch (e) {
      // Il giro fallito resta salvato (ragionamento compreso) con il motivo.
      if (!replySaved) await handle?.finish('errore', { errore: e instanceof HttpException ? e.message : 'Errore interno' }).catch(() => undefined);
      throw e;
    } finally {
      // Solo il proprio: un giro che ha preso il lucchetto scaduto ha registrato il suo.
      if (this.running.get(conv.id) === abort) this.running.delete(conv.id);
      // Domanda rimasta (risposta salvata o documento già modificato): chi rimanda dalla coda non deve ripeterla.
      if (track) track.questionKept = unanswered === null;
      // Errore qui: non deve coprire quello del giro né lasciare la conversazione bloccata.
      if (unanswered) await this.ds.getRepository(ConversationMessageRow).delete({ id: unanswered }).catch(() => undefined);
      // L'approvazione delle correzioni vale per un giro, anche se fallisce: per altre modifiche l'operatore
      // approva di nuovo.
      if (approved.length) await this.ds.getRepository(ConversationDocument).update({ id: In(approved) }, { revisioneApprovata: false });
    }
  }

  /** Coda con la conversazione libera: prende il lucchetto (se la coda non è vuota) e la manda. */
  private async drain(convId: string): Promise<void> {
    // Coda vuota: niente lucchetto (un invio appena arrivato non deve trovare la conversazione occupata).
    if (!(await this.ds.getRepository(ConversationQueueRow).exists({ where: { conversazione: convId } }).catch(() => false))) return;
    if (!(await this.lock(convId).catch(() => false))) return;
    await this.continueQueue(convId);
  }

  /**
   * Con il lucchetto già preso: messaggi in coda → un giro (uniti), finché ce ne sono; poi libera la conversazione.
   * Gira sul server anche senza nessuno collegato. «Interrompi» ferma anche la coda. Se un giro fallisce i messaggi
   * tornano in coda (salvo domanda rimasta, es. documento già modificato) e non ripartono da soli: modello giù,
   * niente tentativi a vuoto.
   */
  private async continueQueue(convId: string): Promise<void> {
    const queue = this.ds.getRepository(ConversationQueueRow);
    try {
      for (;;) {
        if (this.noDrain.delete(convId)) return;
        const conv = await this.ds.getRepository(Conversation).findOneBy({ id: convId });
        if (!conv) return;
        const deleted = (await this.ds.query('DELETE FROM conversation_queue WHERE conversazione = $1 RETURNING id, testo, creato', [convId])) as unknown[];
        const items = ((Array.isArray(deleted[0]) ? deleted[0] : deleted) as { id: string; testo: string; creato: Date }[])
          .map((r) => ({ id: r.id, conversazione: convId, testo: r.testo, creato: new Date(r.creato) }))
          .sort((a, b) => a.creato.getTime() - b.creato.getTime());
        if (!items.length) return;
        await this.publishQueue(convId);
        const track = { questionKept: false };
        try {
          await this.turn(conv, conv.proprietario, items.map((i) => i.testo).join('\n\n'), new Date(), undefined, track);
        } catch (e) {
          if (!track.questionKept) await queue.insert(items).catch(() => this.logger.error('Coda non ripristinata dopo un giro fallito'));
          await this.publishQueue(convId).catch(() => undefined);
          this.logger.warn(`Giro dalla coda non riuscito (${e instanceof Error ? e.name : 'errore'})`);
          this.noDrain.delete(convId);
          return;
        }
      }
    } catch (e) {
      this.logger.error(`Coda della conversazione non elaborata (${e instanceof Error ? e.name : 'errore'})`);
    } finally {
      await this.unlock(convId).catch(() => this.logger.error('Conversazione non liberata dopo la coda'));
    }
  }

  /**
   * Avvio: le conversazioni occupate da un processo caduto si liberano (un solo backend: nessun altro giro è in
   * corso) e le code rimaste ripartono.
   */
  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.ds.query('UPDATE conversations SET in_corso_dal = NULL WHERE in_corso_dal IS NOT NULL');
      const rows = (await this.ds.query('SELECT DISTINCT conversazione FROM conversation_queue')) as { conversazione: string }[];
      for (const r of rows) void this.drain(r.conversazione);
    } catch (e) {
      this.logger.error(`Code non riprese all'avvio (${e instanceof Error ? e.name : 'errore'})`);
    }
  }

  private async queueOf(convId: string): Promise<QueuedMessage[]> {
    const rows = await this.ds.getRepository(ConversationQueueRow).find({ where: { conversazione: convId }, order: { creato: 'ASC' } });
    return rows.map((r) => ({ id: r.id, testo: r.testo, creato: r.creato.toISOString() }));
  }

  private async publishQueue(convId: string): Promise<void> {
    this.runs.publish(convId, { tipo: 'coda', coda: await this.queueOf(convId) });
  }

  /** Messaggio in coda: parte subito se il modello è libero, altrimenti alla fine del giro in corso. */
  async enqueue(owner: string, convId: string, testo: string): Promise<QueuedMessage> {
    const conv = await this.conversations.entity(owner, convId);
    const repo = this.ds.getRepository(ConversationQueueRow);
    const id = randomUUID();
    await repo.insert({ id, conversazione: conv.id, testo });
    const row = await repo.findOneByOrFail({ id });
    // Un messaggio nuovo dopo «Interrompi»: l'operatore vuole proseguire.
    this.noDrain.delete(conv.id);
    await this.publishQueue(conv.id);
    if (!this.running.has(conv.id)) void this.drain(conv.id);
    return { id: row.id, testo: row.testo, creato: row.creato.toISOString() };
  }

  async dequeue(owner: string, convId: string, itemId: string): Promise<void> {
    const conv = await this.conversations.entity(owner, convId);
    const res = await this.ds.getRepository(ConversationQueueRow).delete({ id: itemId, conversazione: conv.id });
    if (!res.affected) throw new NotFoundException('messaggio non in coda');
    await this.publishQueue(conv.id);
  }

  /** «Invia subito»: interrompe il giro in corso (la coda parte alla sua fine) o, se libero, manda la coda. */
  async sendNow(owner: string, convId: string): Promise<void> {
    const conv = await this.conversations.entity(owner, convId);
    // Coda vuota (tolta da un'altra scheda o già partita): niente da mandare, il giro in corso continua.
    if (!(await this.ds.getRepository(ConversationQueueRow).exists({ where: { conversazione: conv.id } }))) return;
    this.noDrain.delete(conv.id);
    const run = this.running.get(conv.id);
    if (run) run.abort();
    else void this.drain(conv.id);
  }

  /** Canale live: prima la coda, poi (se c'è) il giro in corso completo, poi gli eventi. */
  async subscribe(owner: string, convId: string, fn: (e: AssistantStreamEvent) => void): Promise<() => void> {
    const conv = await this.conversations.entity(owner, convId);
    fn({ tipo: 'coda', coda: await this.queueOf(conv.id) });
    return this.runs.subscribe(conv.id, fn);
  }

  async getRun(owner: string, convId: string, runId: string): Promise<AssistantRun> {
    const conv = await this.conversations.entity(owner, convId);
    return this.runs.get(conv.id, runId);
  }

  /** L'operatore ferma la risposta in corso (e la coda); la risposta salvata dice che è interrotta. */
  async interrupt(owner: string, convId: string): Promise<void> {
    const conv = await this.conversations.entity(owner, convId);
    const run = this.running.get(conv.id);
    if (!run) throw new ConflictException('Nessuna risposta in corso');
    this.noDrain.add(conv.id);
    run.abort();
  }

  /** Chiamate di servizio (titolo, riassunto): mai ragionamento, salvo LLM_THINKING=server. */
  private noThinking(): { thinking?: boolean } {
    return this.llm.thinking === 'server' ? {} : { thinking: false };
  }

  /** Titolo di una chat dalla sua prima domanda, mai sopra un titolo dato dall'operatore. Gli errori non fanno fallire l'invio. */
  private async nameChat(id: string): Promise<void> {
    const first = await this.ds
      .getRepository(ConversationMessageRow)
      .findOne({ where: { conversazione: id, ruolo: 'user' }, order: { ordine: 'ASC' } });
    if (!first) return;
    const question = first.contenuto;
    let title = '';
    try {
      const res = await this.llm.chat({
        messages: [
          { role: 'system', content: TITLE_PROMPT },
          { role: 'user', content: question.slice(0, 1000) },
        ],
        ...this.noThinking(),
      });
      title = cleanTitle(res.content);
    } catch {
      // titolo di riserva
    }
    const generated = Boolean(title);
    if (!title) title = fallbackTitle(question) || CHAT_TITLE_PLACEHOLDER;
    await this.ds.getRepository(Conversation).update({ id, titolo: CHAT_TITLE_PLACEHOLDER }, { titolo: title });
    this.logger.log(`titolo chat ${generated ? 'generato' : 'di riserva'}`);
  }

  /**
   * Riassunto in background dopo la risposta. Salvato solo se nel frattempo nessun altro giro ha già riassunto
   * (riassunto_fino_a invariato). Errori solo nel log, senza testo.
   */
  private async summarizeLater(id: string, previous: string | null, fromOrdine: number, messages: ConversationMessageRow[]): Promise<void> {
    // Uno alla volta per conversazione: un secondo invio ravvicinato non rifà lo stesso riassunto (verrebbe scartato).
    if (this.summarizing.has(id)) return;
    this.summarizing.add(id);
    try {
      const riassunto = await this.summarize(previous, messages);
      await this.ds
        .getRepository(Conversation)
        .update({ id, riassuntoFinoA: fromOrdine }, { riassunto, riassuntoFinoA: messages.at(-1)!.ordine });
    } catch (e) {
      // Solo il tipo di errore: il messaggio può contenere testo della conversazione.
      this.logger.warn(`riassunto della conversazione non riuscito (${e instanceof Error ? e.name : 'errore sconosciuto'})`);
    } finally {
      this.summarizing.delete(id);
    }
  }

  /** Riassunto dei messaggi che escono dal contesto, a partire dal riassunto precedente. Senza strumenti. */
  private async summarize(previous: string | null, messages: ConversationMessageRow[]): Promise<string> {
    const transcript = messages.map((m) => `${m.ruolo === 'user' ? 'Operatore' : 'Assistente'}: ${m.contenuto}`).join('\n\n');
    try {
      const res = await this.llm.chat({
        messages: [
          { role: 'system', content: SUMMARY_PROMPT },
          { role: 'user', content: (previous ? `Riassunto precedente: ${previous}\n\n` : '') + transcript },
        ],
        ...this.noThinking(),
      });
      return res.content.trim().slice(0, SUMMARY_MAX);
    } catch (e) {
      if (e instanceof LlmError) {
        this.logger.warn(`modello: errore nel riassunto: ${e.message}`);
        throw new ServiceUnavailableException(e.message);
      }
      throw e;
    }
  }

  /**
   * Ciclo strumenti: il modello chiede query Tinn, norme, fonti o documenti, il backend le esegue e gli
   * restituisce i risultati, finché il modello risponde in testo o finiscono i passi.
   */
  async chat(history: AssistantMessage[], username: string, now: Date = new Date(), options: ChatOptions = {}): Promise<ChatOutcome> {
    const [toolset, profile, backup] = await Promise.all([this.tools.toolset(), this.settings.profile(), this.tools.backupDate()]);
    const today = now.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Rome' });
    // Prompt di sistema uguale per tutte le conversazioni del giorno; il contesto della conversazione dopo, a parte:
    // il server del modello riusa l'inizio identico delle richieste (prompt + strumenti).
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt(today, toolset.tinnAvailable, backup) },
      ...(options.context ? [{ role: 'user' as const, content: `Contesto della conversazione (non è una domanda):\n${options.context}` }] : []),
      ...compressHistory(history),
    ];
    const docTools = options.documents ?? null;
    const tools = [...toolset.tools, ...(docTools ? docTools.definitions : []), ASK_OPERATOR_TOOL];
    const steps: AssistantStep[] = [];
    const modifiche: DocumentChange[] = [];
    const mode = this.llm.thinking;
    // Revisione critica della bozza solo se il giro la merita: atto o documenti da scrivere/rivedere, oppure norme/fonti
    // o più famiglie di strumenti usate in questo giro. Non basta il seguito di una conversazione («Rispondi solo: ok»)
    // né un documento in sola lettura (offerta allegata a una chat: la revisione raddoppiava i tempi).
    const focusedFromStart = Boolean(options.atto) || Boolean(options.edits);
    const focusedNow = () => focusedFromStart || needsReasoning({ atto: false, tools: steps.map((s) => s.tool) });
    // Ragionamento a ogni passo anche nel seguito di una conversazione (la domanda si appoggia alle risposte prima).
    const followUp = history.some((m) => m.role === 'assistant');
    const stepThinking = mode === 'auto' && (focusedFromStart || Boolean(options.documents) || followUp);
    let draft: string | null = null;
    // Streaming: il testo già mostrato che non diventa la risposta (bozza, testo prima di tool call) si ritira.
    const emit = options.onEvent;
    let shown = false;
    // Bozza da ritirare: resta a schermo durante la revisione, si ritira al primo testo o passo che la sostituisce.
    let withdraw = false;
    // Una tool call scritta come testo (`<tool_call>…`) non va a schermo: da lì in poi la chiamata tace. Un inizio che
    // potrebbe esserlo («<») si trattiene e si manda appena si vede che non lo è.
    const live = (): { onDelta?: (t: string) => void } => {
      if (!emit) return {};
      let acc = '';
      let sent = 0;
      return {
        onDelta: (t) => {
          acc += t;
          if (acc.includes('<tool_call>') || '<tool_call>'.startsWith(acc.trimStart())) return;
          const delta = acc.slice(sent);
          sent = acc.length;
          if (!delta) return;
          if (withdraw) emit({ tipo: 'ricomincia' });
          withdraw = false;
          shown = true;
          emit({ tipo: 'testo', delta });
        },
      };
    };
    const restart = () => {
      if (emit && (shown || withdraw)) emit({ tipo: 'ricomincia' });
      shown = false;
      withdraw = false;
    };
    // Risposta finale = bozza: se la bozza è già stata ritirata, torna a schermo.
    const showDraft = () => {
      if (!emit || draft === null || withdraw) return;
      restart();
      emit({ tipo: 'testo', delta: draft });
    };
    const think = (on: boolean): { thinking?: boolean } => (mode === 'server' ? {} : { thinking: mode === 'auto' && on });
    const finalNeeded = () => draft !== null || (!stepThinking && focusedNow());
    // Ogni chiamata al modello: interruzione, ragionamento a schermo, token e durata (a schermo e salvati).
    const uso: LlmCallInfo[] = [];
    const stopIfAborted = () => {
      if (options.signal?.aborted) throw new LlmAbortedError();
    };
    const ask = async (req: ChatRequest): Promise<ChatResult> => {
      stopIfAborted();
      // Debug (dev): la richiesta completa resta nel giro, legata a questa chiamata.
      if (emit && this.llm.savePrompts) emit({ tipo: 'prompt', prompt: promptSnapshot(req) });
      const t0 = Date.now();
      const res = await this.llm.chat({
        ...req,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(emit ? { onReasoning: (delta: string) => emit({ tipo: 'ragionamento', delta }) } : {}),
      });
      const info: LlmCallInfo = {
        durataMs: Date.now() - t0,
        promptTokens: res.usage?.prompt ?? null,
        completionTokens: res.usage?.completion ?? null,
        reasoningTokens: res.usage?.reasoning ?? null,
        fine: res.finishReason ?? null,
      };
      uso.push(info);
      emit?.({ tipo: 'chiamata', chiamata: info });
      return res;
    };

    // Primo messaggio del passo corrente: i risultati da lì in poi non si accorciano.
    let stepStart = messages.length;

    try {
      for (let i = 0; i < this.llm.maxSteps; i++) {
        const res = await ask({ messages: trimToolResults(messages, stepStart), tools, ...think(stepThinking || draft !== null), ...live() });
        if (res.toolCalls.length === 0) {
          const answer = visible(res.content);
          if (draft === null && answer && mode !== 'off' && focusedNow()) {
            // Bozza: si rivede (con gli strumenti) prima di rispondere. A video resta, segnata come in revisione.
            draft = answer;
            emit?.({ tipo: 'revisione' });
            withdraw = shown;
            shown = false;
            // stepStart resta: la revisione vede i risultati interi come li ha visti la bozza.
            messages.push({ role: 'assistant', content: answer }, options.edits ? REVIEW_EDITS : REVIEW);
            continue;
          }
          // Revisione vuota (tutto nel ragionamento): resta la bozza, a schermo.
          if (!answer) showDraft();
          return this.done(answer || draft || '', steps, modifiche, username, uso);
        }
        restart();
        // Domande all'operatore: il giro finisce qui, le altre chiamate dello stesso passo non partono.
        const question = res.toolCalls.find((c) => c.name === ASK_OPERATOR);
        if (question) {
          emit?.({ tipo: 'passo', strumento: question.name, parametri: question.arguments });
          steps.push({ tool: question.name, params: question.arguments });
          return this.done(askOperatorReply(question.arguments), steps, modifiche, username, uso);
        }
        for (const c of res.toolCalls) emit?.({ tipo: 'passo', strumento: c.name, parametri: c.arguments });
        messages.push({ role: 'assistant', content: res.content, toolCalls: res.toolCalls });
        stepStart = messages.length;
        const offered = tools.map((t) => t.name);
        const runTool = (call: (typeof res.toolCalls)[number]): Promise<{ text: string; step: AssistantStep; change?: DocumentChange | null }> => {
          // documento_*: decide il documento (es. correzioni non ancora approvate, con il suo messaggio).
          if (!offered.includes(call.name) && !(docTools && call.name.startsWith('documento_'))) {
            const error = unknownToolError(call.name, offered);
            return Promise.resolve({ text: JSON.stringify({ error }), step: { tool: call.name, params: call.arguments, error } });
          }
          return draft !== null && call.name in EDIT_TOOLS
            ? // In revisione le modifiche sono già fatte: ripeterle duplicherebbe paragrafi o colpirebbe il § sbagliato.
              Promise.resolve({ text: EDITS_DONE, step: { tool: call.name, params: call.arguments } })
            : docTools && call.name.startsWith('documento_')
            ? docTools.run(call.name, call.arguments, profile)
            : this.tools.run(toolset, call.name, call.arguments, profile);
        };
        // Un errore non previsto di uno strumento torna al modello come testo: la risposta continua.
        const runOne = (call: (typeof res.toolCalls)[number]): ReturnType<typeof runTool> =>
          runTool(call).catch((e: unknown) => ({
            text: JSON.stringify({ error: `errore dello strumento (${e instanceof Error ? e.name : 'sconosciuto'})` }),
            step: { tool: call.name, params: call.arguments } as AssistantStep,
          }));
        // Query, norme e fonti dello stesso passo insieme; con un documento_* in fila (modificano lo stesso file).
        stopIfAborted();
        let outs: Awaited<ReturnType<typeof runOne>>[];
        if (res.toolCalls.some((c) => c.name.startsWith('documento_'))) {
          outs = [];
          for (const call of res.toolCalls) {
            // Fermata a metà passo: le modifiche successive non si applicano.
            stopIfAborted();
            outs.push(await runOne(call));
          }
        } else {
          outs = await Promise.all(res.toolCalls.map(runOne));
        }
        for (const [k, call] of res.toolCalls.entries()) {
          const out = outs[k]!;
          if (out.change) {
            modifiche.push(out.change);
            options.onChange?.();
          }
          steps.push(out.step);
          messages.push({ role: 'tool', toolCallId: call.id, content: out.text });
        }
      }
      // Passi finiti: ultima chiamata con gli strumenti non usabili, il modello risponde con quello che ha.
      messages.push(ANSWER_NOW);
      const last = await ask({ messages: trimToolResults(messages, stepStart), tools, toolChoice: 'none', ...think(stepThinking || finalNeeded()), ...live() });
      let reply = visible(last.content);
      if (!reply) {
        // Il modello voleva altri strumenti (vLLM con tool_choice none restituisce testo vuoto): ultima chiamata
        // senza strumenti, l'inizio della richiesta cambia ma succede di rado.
        restart();
        const plain = await ask({ messages: trimToolResults(messages, stepStart), ...think(stepThinking || finalNeeded()), ...live() });
        reply = visible(plain.content);
      }
      if (!reply) showDraft();
      return this.done(reply || draft || '', steps, modifiche, username, uso);
    } catch (e) {
      // Interrotta: si salva quello che c'è (passi, modifiche, token), con l'avviso al posto della risposta.
      // Bozza già scritta (e a schermo): resta, con l'avviso.
      if (e instanceof LlmAbortedError) return this.done(draft ? `${draft}

${INTERRUPTED}` : INTERRUPTED, steps, modifiche, username, uso);
      if (e instanceof LlmError) {
        // Messaggio del server del modello (mai il testo della conversazione): senza, l'errore resta muto.
        this.logger.warn(`modello: errore per ${username}: ${e.message}`);
        throw new ServiceUnavailableException(e.message);
      }
      throw e;
    }
  }

  private done(content: string, steps: AssistantStep[], modifiche: DocumentChange[], username: string, uso: LlmCallInfo[] = []): ChatOutcome {
    // Nel log chi e quali strumenti, mai domande, risultati o testo dei documenti (possono contenere dati personali).
    this.logger.log(`assistente: ${username}, strumenti ${steps.map((s) => s.tool).join(',') || '-'}`);
    return { reply: content.trim() || 'Il modello non ha prodotto una risposta.', steps, modifiche, uso };
  }
}
