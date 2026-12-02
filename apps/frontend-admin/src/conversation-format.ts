import type { AttivitaAtto, ConversationDocumentInfo, ConversationSummary, DocumentChange, TipoAtto } from '@attipa/shared-types';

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
    if (!d.file && s.azione === 'revisionare') errors.push(`${n}: per la revisione carica il file.`);
    if (!d.file && s.azione === 'parere') errors.push(`${n}: per il parere carica il file.`);
    if (d.file && !/\.(rtf|docx|pdf)$/i.test(d.file.name)) errors.push(`${n}: formato non ammesso (RTF, DOCX o PDF).`);
    else if (d.file && d.file.size > MAX_FILE_BYTES) errors.push(`${n}: file oltre 20 MB.`);
  });
  return errors;
}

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
