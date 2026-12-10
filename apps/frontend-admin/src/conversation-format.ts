import type { AttivitaAtto, ConversationDocumentInfo, Intervista, ConversationSummary, DocumentChange, LlmCallInfo, TipoAtto } from '@attipa/shared-types';

export const TIPI_ATTO: { value: TipoAtto; label: string }[] = [
  { value: 'determina', label: 'Determina' },
  { value: 'delibera', label: 'Delibera' },
  { value: 'ordinanza', label: 'Ordinanza' },
  { value: 'regolamento', label: 'Regolamento' },
  { value: 'bando', label: 'Bando di gara' },
  { value: 'capitolato', label: 'Capitolato' },
  { value: 'altro', label: 'Altro' },
];

export const ATTIVITA: { value: AttivitaAtto; label: string; description: string }[] = [
  { value: 'scrivere', label: 'Scrivere', description: 'Preparare uno o più atti, partendo dal tuo modello o da una bozza.' },
  { value: 'revisionare', label: 'Revisionare', description: "Controllare un atto: prima le osservazioni, le correzioni solo dopo la tua approvazione." },
  { value: 'parere', label: 'Parere', description: 'Un parere su un atto o su una domanda: i documenti restano in sola lettura.' },
];

export const MAX_DOCUMENTI = 5;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const FILE_ACCEPT = '.rtf,.docx,.pdf';

export interface InterviewDocument {
  tipo: TipoAtto | null;
  tipoLibero: string;
  file: { name: string; size: number } | null;
  /** Già caricato nella chat da trasformare in atto: il file c'è già. */
  uploaded?: boolean;
}

export interface InterviewState {
  azione: AttivitaAtto | null;
  documenti: InterviewDocument[];
}

/** Cosa manca o non va nell'intervista; vuoto = si può iniziare. */
export function interviewErrors(s: InterviewState): string[] {
  if (!s.azione) return ['Scegli cosa fare.'];
  if (s.documenti.length > MAX_DOCUMENTI) return [`Al massimo ${MAX_DOCUMENTI} documenti.`];
  if (!s.documenti.length && s.azione !== 'parere') return ['Scegli almeno un documento.'];
  const errors: string[] = [];
  s.documenti.forEach((d, i) => {
    const n = `Documento ${i + 1}`;
    if (!d.tipo) errors.push(`${n}: scegli il tipo.`);
    else if (d.tipo === 'altro' && !d.tipoLibero.trim()) errors.push(`${n}: scrivi che documento è.`);
    if (!d.file && !d.uploaded && s.azione === 'revisionare') errors.push(`${n}: per la revisione carica il file.`);
    if (!d.file && !d.uploaded && s.azione === 'parere') errors.push(`${n}: per il parere carica il file.`);
    if (d.file && !/\.(rtf|docx|pdf)$/i.test(d.file.name)) errors.push(`${n}: formato non ammesso (RTF, DOCX o PDF).`);
    else if (d.file && d.file.size > MAX_FILE_BYTES) errors.push(`${n}: file oltre 20 MB.`);
  });
  return errors;
}

/** Allegato di una chat: solo contesto, in sola lettura, col nome del file. */
export const chatAttachment = (file: File): { tipo: 'altro'; tipoLibero: string; azione: 'parere'; file: File } => ({
  tipo: 'altro',
  tipoLibero: file.name.slice(0, 80),
  azione: 'parere',
  file,
});

/** «2. verbale.pdf»: allegato di una chat. */
export const attachmentLabel = (d: ConversationDocumentInfo): string => `${d.numero}. ${d.nomeFile ?? tipoLabel(d.tipo, d.tipoLibero)}`;

export const tipoLabel = (tipo: TipoAtto, tipoLibero?: string | null): string =>
  tipo === 'altro' ? tipoLibero?.trim() || 'Documento' : (TIPI_ATTO.find((t) => t.value === tipo)?.label ?? tipo);

/** «1. Determina — scrivere — Det_affid.rtf (3 modifiche)» */
export function documentLabel(d: ConversationDocumentInfo): string {
  const changes = d.modifiche ? ` (${d.modifiche} ${d.modifiche === 1 ? 'modifica' : 'modifiche'})` : '';
  return `${d.numero}. ${tipoLabel(d.tipo, d.tipoLibero)} — ${d.azione} — ${d.nomeFile ?? 'bozza'}${changes}`;
}

const OP_LABEL: Record<DocumentChange['op'], string> = { sostituisci: 'sostituito', inserisci_dopo: 'inserito', elimina: 'eliminato' };

/** «Doc 1 §12 sostituito» */
export const changeLine = (c: DocumentChange): string => `Doc ${c.documento} §${c.n} ${OP_LABEL[c.op]}`;

/** Fissate prima, poi le più recenti. */
export function sortConversations(list: ConversationSummary[]): ConversationSummary[] {
  return [...list].sort((a, b) => Number(b.fissata) - Number(a.fissata) || b.ultimaAttivita.localeCompare(a.ultimaAttivita));
}

export interface ConvertInput {
  azione: AttivitaAtto;
  documenti: { tipo: TipoAtto; tipoLibero: string; file: File | null; uploaded: boolean }[];
}

/**
 * Trasforma una chat in atto, poi carica i documenti nuovi dell'intervista. Se la trasformazione riesce, un
 * caricamento fallito non la annulla: torna come nota da mostrare nell'atto.
 */
export async function convertChat(
  id: string,
  r: ConvertInput,
  api: {
    convertToAct: (id: string, i: Intervista) => Promise<unknown>;
    addDocument: (id: string, d: { tipo: TipoAtto; tipoLibero?: string; azione: AttivitaAtto; file: File | null }) => Promise<unknown>;
  },
): Promise<string[]> {
  await api.convertToAct(id, {
    azione: r.azione,
    documenti: r.documenti.map((d) => (d.tipo === 'altro' ? { tipo: d.tipo, tipoLibero: d.tipoLibero } : { tipo: d.tipo })),
  });
  const problems: string[] = [];
  for (const [i, d] of r.documenti.entries()) {
    if (d.uploaded) continue;
    try {
      await api.addDocument(id, { tipo: d.tipo, ...(d.tipo === 'altro' ? { tipoLibero: d.tipoLibero } : {}), azione: r.azione, file: d.file });
    } catch (e) {
      problems.push(`Documento ${i + 1} (${tipoLabel(d.tipo, d.tipoLibero)}): ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return problems;
}

/** Interi con il punto delle migliaia anche a 4 cifre («2.100»: it-IT non raggruppa sotto 10.000). */
export const num = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
export const seconds = (ms: number): string => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};
const tokens = (prompt: number, completion: number, reasoning: number | null): string =>
  `${num(prompt)} in · ${num(completion)} out${reasoning !== null ? ` (${num(reasoning)} ragionamento)` : ''}`;

/** Una chiamata al modello: «12.345 in · 2.100 out (1.900 ragionamento) · 45 s · stop». */
export function callLine(c: LlmCallInfo): string {
  const t = c.promptTokens !== null && c.completionTokens !== null ? tokens(c.promptTokens, c.completionTokens, c.reasoningTokens) : 'token non dichiarati';
  const fine = c.fine === 'length' ? 'LIMITE DI TOKEN raggiunto' : c.fine;
  return [t, seconds(c.durataMs), fine].filter(Boolean).join(' · ');
}

/** Totale delle chiamate di una risposta; vuoto se non ce ne sono (domande, messaggi precedenti). */
export function usoSummary(uso: LlmCallInfo[]): string {
  if (!uso.length) return '';
  const sum = (f: (c: LlmCallInfo) => number | null) => uso.reduce<number | null>((t, c) => (f(c) === null ? t : (t ?? 0) + f(c)!), null);
  const prompt = sum((c) => c.promptTokens);
  const completion = sum((c) => c.completionTokens);
  const t = prompt !== null && completion !== null ? tokens(prompt, completion, sum((c) => c.reasoningTokens)) : 'token non dichiarati';
  return [`${uso.length} ${uso.length === 1 ? 'chiamata' : 'chiamate'}`, t, seconds(uso.reduce((n, c) => n + c.durataMs, 0))].join(' · ');
}
