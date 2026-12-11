import type { AssistantRun, AssistantStreamEvent, ConversationMessage, PromptSnapshot, RunCall, RunSummary } from '@attipa/shared-types';
import { stepText } from './api';
import { num, seconds } from './conversation-format';

/** Cosa sta facendo l'assistente adesso. */
export type Fase = 'attesa' | 'ragiona' | 'scrive' | 'strumenti';

/** Una chiamata al modello con il suo ragionamento; `info` null = chiamata in corso. */
export type LiveCall = RunCall;

/** Giro come lo mostra la pagina: lo stato salvato sul server più fase, tempo e token stimati della chiamata in corso. */
export interface LiveRun {
  domanda: string;
  passi: string[];
  testo: string;
  /** L'ultima è sempre quella in corso. */
  chiamate: LiveCall[];
  /** Inizio della fase attuale, ms: fine della chiamata precedente, poi primo frammento della nuova. */
  inizio: number;
  /** Frammenti ricevuti nella chiamata in corso (con la decodifica speculativa più token ciascuno). */
  pezzi: number;
  /** Caratteri ricevuti nella chiamata in corso (ragionamento e testo). */
  caratteri: number;
  /** Token per carattere dell'ultima chiamata finita (token veri dal server); null finché non ce n'è una. */
  tokenPerCar: number | null;
  fase: Fase;
  /** Il testo a video è la bozza, in revisione critica: la risposta rivista lo sostituirà. */
  revisione: boolean;
}

export const startRun = (now: number, domanda = ''): LiveRun => ({ domanda, passi: [], testo: '', chiamate: [{ info: null, ragionamento: '' }], inizio: now, pezzi: 0, caratteri: 0, tokenPerCar: null, fase: 'attesa', revisione: false });

const withCurrent = (r: LiveRun, f: (c: LiveCall) => LiveCall): LiveCall[] => [...r.chiamate.slice(0, -1), f(r.chiamate[r.chiamate.length - 1]!)];

/** Primo frammento della chiamata: da qui tempo e velocità (prima: strumenti e lettura della richiesta). */
const first = (r: LiveRun, now: number): number => (r.pezzi === 0 ? now : r.inizio);

export function applyEvent(r: LiveRun, e: AssistantStreamEvent, now: number): LiveRun {
  switch (e.tipo) {
    case 'passo':
      return { ...r, passi: [...r.passi, stepText(e)] };
    case 'testo':
      return { ...r, testo: r.testo + e.delta, inizio: first(r, now), pezzi: r.pezzi + 1, caratteri: r.caratteri + e.delta.length, fase: 'scrive' };
    case 'ricomincia':
      return { ...r, testo: '', revisione: false };
    case 'revisione':
      return { ...r, revisione: true, chiamate: withCurrent(r, (c) => ({ ...c, revisione: true })) };
    case 'ragionamento':
      return {
        ...r,
        chiamate: withCurrent(r, (c) => ({ ...c, ragionamento: c.ragionamento + e.delta })),
        inizio: first(r, now),
        pezzi: r.pezzi + 1,
        caratteri: r.caratteri + e.delta.length,
        fase: 'ragiona',
      };
    case 'chiamata':
      return {
        ...r,
        chiamate: [
          ...withCurrent(r, (c) => ({ ...c, info: e.chiamata })),
          // Dopo l'inizio della revisione anche le chiamate che seguono gli strumenti sono di revisione.
          r.chiamate[r.chiamate.length - 1]?.revisione ? { info: null, ragionamento: '', revisione: true } : { info: null, ragionamento: '' },
        ],
        inizio: now,
        pezzi: 0,
        caratteri: 0,
        tokenPerCar: e.chiamata.completionTokens && r.caratteri > 0 ? e.chiamata.completionTokens / r.caratteri : r.tokenPerCar,
        fase: e.chiamata.fine === 'tool_calls' ? 'strumenti' : 'attesa',
      };
    default:
      return r;
  }
}

const FASE: Record<Fase, string> = { attesa: 'in attesa del modello', ragiona: 'ragiona', scrive: 'scrive', strumenti: 'esegue gli strumenti' };

const perSecond = (n: number, ms: number) => (ms > 0 ? (n / ms) * 1000 : 0).toFixed(1).replace('.', ',');

/**
 * «ragiona · 50 s · ≈ 2.345 token · 46,9 token/s». I frammenti non sono token (con la decodifica speculativa ne
 * portano diversi): token stimati dai caratteri con il rapporto dell'ultima chiamata finita; prima, solo caratteri.
 * I token veri a fine chiamata.
 */
export function currentLine(r: LiveRun, now: number): string {
  const ms = Math.max(0, now - r.inizio);
  const parts = [FASE[r.fase], seconds(ms)];
  if (r.caratteri > 0 && r.fase !== 'strumenti') {
    if (r.tokenPerCar) {
      const tokens = Math.round(r.caratteri * r.tokenPerCar);
      parts.push(`≈ ${num(tokens)} token`, `${perSecond(tokens, ms)} token/s`);
    } else {
      parts.push(`${num(r.caratteri)} caratteri`, `${perSecond(r.caratteri, ms)} car/s`);
    }
  }
  return parts.join(' · ');
}

/** Stessa frase (almeno 40 caratteri) ripetuta 3 volte o più: il modello sembra girare a vuoto. */
export function looksLooping(text: string): boolean {
  const seen = new Map<string, number>();
  for (const raw of text.split(/[\n.!?]+/)) {
    const s = raw.trim().toLowerCase().replace(/\s+/g, ' ');
    if (s.length < 40) continue;
    const n = (seen.get(s) ?? 0) + 1;
    if (n >= 3) return true;
    seen.set(s, n);
  }
  return false;
}

/** Giro dal server (all'apertura del canale live o dal dettaglio) → pagina; i tempi ripartono da `now`. */
export function fromRun(g: AssistantRun, now: number): LiveRun {
  const last = g.chiamate[g.chiamate.length - 1];
  const inCorso = g.stato === 'in_corso';
  return {
    domanda: g.domanda,
    passi: g.passi.map(stepText),
    testo: g.testo,
    chiamate: inCorso && (!last || last.info) ? [...g.chiamate, { info: null, ragionamento: '' }] : g.chiamate,
    inizio: now,
    pezzi: 0,
    caratteri: 0,
    tokenPerCar: null,
    fase: inCorso && last && !last.info && last.ragionamento ? 'ragiona' : inCorso && g.testo ? 'scrive' : 'attesa',
    // Dal server non si distingue la bozza dai primi pezzi della risposta rivista: in corso dopo la revisione = bozza.
    revisione: inCorso && g.chiamate.some((c) => c.revisione),
  };
}

/** Messaggi e giri non riusciti nell'ordine in cui sono avvenuti. */
export function timeline(messaggi: ConversationMessage[], falliti: RunSummary[]): ({ m: ConversationMessage } | { g: RunSummary })[] {
  const items = [...messaggi.map((m) => ({ t: m.creato, x: { m } })), ...falliti.map((g) => ({ t: g.inizio, x: { g } }))];
  return items.sort((a, b) => a.t.localeCompare(b.t)).map((i) => i.x);
}

/** Domanda del giro in corso da mostrare, se la conversazione caricata non la contiene già. */
export function pendingQuestion(run: LiveRun | null, messaggi: ConversationMessage[]): string | null {
  if (!run?.domanda) return null;
  const last = messaggi[messaggi.length - 1];
  return last?.ruolo === 'user' && last.contenuto === run.domanda ? null : run.domanda;
}

/** Chiamata senza statistiche del modello: dal vivo se il giro è in corso, altrimenti troncata (es. Interrompi). */
export function openCallLabel(run: LiveRun, now: number, running: boolean): string {
  return running ? `In corso: ${currentLine(run, now)}` : 'Chiamata interrotta prima della fine';
}

/** Riga di riepilogo del prompt mandato al modello in una chiamata (debug). */
export function promptSummary(p: PromptSnapshot): string {
  const chars = p.messaggi.reduce((n, m) => n + m.testo.length, 0);
  const thinking = p.ragionamento === null ? 'deciso dal server' : p.ragionamento ? 'sì' : 'no';
  return `Prompt: ${p.messaggi.length} messaggi · ${num(chars)} caratteri · ${p.strumenti.length} strumenti${p.toolChoice === 'none' ? ' (non usabili)' : ''} · ragionamento ${thinking}`;
}
