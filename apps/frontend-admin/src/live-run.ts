import type { AssistantStreamEvent, LlmCallInfo } from '@attipa/shared-types';
import { stepText } from './api';
import { num, seconds } from './conversation-format';

/** Cosa sta facendo l'assistente adesso. */
export type Fase = 'attesa' | 'ragiona' | 'scrive' | 'strumenti';

/** Una chiamata al modello con il suo ragionamento; `info` null = chiamata in corso. */
export interface LiveCall {
  info: LlmCallInfo | null;
  ragionamento: string;
}

/** Risposta in corso: solo a video, il ragionamento non è salvato. */
export interface LiveRun {
  passi: string[];
  testo: string;
  /** L'ultima è sempre quella in corso. */
  chiamate: LiveCall[];
  /** Inizio della fase attuale, ms: fine della chiamata precedente, poi primo frammento della nuova. */
  inizio: number;
  /** Frammenti ricevuti nella chiamata in corso: in vLLM circa un token ciascuno. */
  pezzi: number;
  fase: Fase;
}

export const startRun = (now: number): LiveRun => ({ passi: [], testo: '', chiamate: [{ info: null, ragionamento: '' }], inizio: now, pezzi: 0, fase: 'attesa' });

const withCurrent = (r: LiveRun, f: (c: LiveCall) => LiveCall): LiveCall[] => [...r.chiamate.slice(0, -1), f(r.chiamate[r.chiamate.length - 1]!)];

/** Primo frammento della chiamata: da qui tempo e velocità (prima: strumenti e lettura della richiesta). */
const first = (r: LiveRun, now: number): number => (r.pezzi === 0 ? now : r.inizio);

export function applyEvent(r: LiveRun, e: AssistantStreamEvent, now: number): LiveRun {
  switch (e.tipo) {
    case 'passo':
      return { ...r, passi: [...r.passi, stepText(e)] };
    case 'testo':
      return { ...r, testo: r.testo + e.delta, inizio: first(r, now), pezzi: r.pezzi + 1, fase: 'scrive' };
    case 'ricomincia':
      return { ...r, testo: '' };
    case 'ragionamento':
      return { ...r, chiamate: withCurrent(r, (c) => ({ ...c, ragionamento: c.ragionamento + e.delta })), inizio: first(r, now), pezzi: r.pezzi + 1, fase: 'ragiona' };
    case 'chiamata':
      return {
        ...r,
        chiamate: [...withCurrent(r, (c) => ({ ...c, info: e.chiamata })), { info: null, ragionamento: '' }],
        inizio: now,
        pezzi: 0,
        fase: e.chiamata.fine === 'tool_calls' ? 'strumenti' : 'attesa',
      };
    default:
      return r;
  }
}

const FASE: Record<Fase, string> = { attesa: 'in attesa del modello', ragiona: 'ragiona', scrive: 'scrive', strumenti: 'esegue gli strumenti' };

/** «ragiona · 1 min 5 s · ≈ 2.345 token · 46,9 token/s»: token stimati dai frammenti, i veri a fine chiamata. */
export function currentLine(r: LiveRun, now: number): string {
  const ms = Math.max(0, now - r.inizio);
  const parts = [FASE[r.fase], seconds(ms)];
  if (r.pezzi > 0 && r.fase !== 'strumenti') {
    const rate = ms > 0 ? (r.pezzi / ms) * 1000 : 0;
    parts.push(`≈ ${num(r.pezzi)} token`, `${rate.toFixed(1).replace('.', ',')} token/s`);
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
