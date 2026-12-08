import type { ContextProfile, RtfParagraph } from '@attipa/shared-types';
import type { ToolDefinition } from '../llm/llm.types.js';
import type { ConversationDocument } from '../entities/conversation-document.entity.js';

export const DOCUMENTO_ELENCO = 'documento_elenco';
export const DOCUMENTO_LEGGI = 'documento_leggi';
export const DOCUMENTO_CERCA = 'documento_cerca';
export const DOCUMENTO_SOSTITUISCI = 'documento_sostituisci';
export const DOCUMENTO_INSERISCI_DOPO = 'documento_inserisci_dopo';
export const DOCUMENTO_ELIMINA = 'documento_elimina';

export const MAX_EDIT_TEXT = 20_000;
const MAX_FOUND = 20;
const EXCERPT = 200;

const DOC = { type: 'integer', description: 'Numero del documento (da documento_elenco). Facoltativo se ce n\'è uno solo.' } as const;
const N = { type: 'integer', description: 'Numero del paragrafo (§n), riferito allo stato attuale del documento.' } as const;
const TESTO = {
  type: 'string',
  description:
    'Testo del paragrafo. **grassetto**, *corsivo*, __sottolineato__. I segnaposto ⟦k⟧ di campi e note del paragrafo vanno tenuti ' +
    '(si scrivono ⟦k⟧, una volta sola); non se ne possono creare di nuovi.',
} as const;

/** Strumenti sui documenti della conversazione (solo assistente interno, non MCP). */
export const DOCUMENT_TOOLS: ToolDefinition[] = [
  {
    name: DOCUMENTO_ELENCO,
    description: 'Elenca i documenti della conversazione: numero, tipo, azione, modello caricato, paragrafi, modifiche.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: DOCUMENTO_LEGGI,
    description:
      'Legge i paragrafi di un documento come §n testo. I paragrafi segnati [sola lettura] non si modificano. ' +
      'Se il testo è lungo indica da quale paragrafo continuare.',
    parameters: {
      type: 'object',
      properties: { doc: DOC, dal: { type: 'integer', description: 'Primo paragrafo (predefinito 1).' }, al: { type: 'integer', description: 'Ultimo paragrafo.' } },
      required: [],
    },
  },
  {
    name: DOCUMENTO_CERCA,
    description: 'Cerca un testo nei paragrafi dei documenti (maiuscole e accenti ignorati): documento, §n ed estratto.',
    parameters: { type: 'object', properties: { testo: { type: 'string', description: 'Testo da cercare.' }, doc: DOC }, required: ['testo'] },
  },
  {
    name: DOCUMENTO_SOSTITUISCI,
    description: 'Sostituisce il testo del paragrafo §n mantenendone la formattazione.',
    parameters: { type: 'object', properties: { doc: DOC, n: N, testo: TESTO }, required: ['n', 'testo'] },
  },
  {
    name: DOCUMENTO_INSERISCI_DOPO,
    description: 'Inserisce un nuovo paragrafo dopo §n (n = 0: in testa al documento).',
    parameters: { type: 'object', properties: { doc: DOC, n: N, testo: TESTO }, required: ['n', 'testo'] },
  },
  {
    name: DOCUMENTO_ELIMINA,
    description: 'Elimina il paragrafo §n (in una tabella ne svuota la cella).',
    parameters: { type: 'object', properties: { doc: DOC, n: N }, required: ['n'] },
  },
];

export const EDIT_TOOLS: Record<string, 'sostituisci' | 'inserisci_dopo' | 'elimina'> = {
  [DOCUMENTO_SOSTITUISCI]: 'sostituisci',
  [DOCUMENTO_INSERISCI_DOPO]: 'inserisci_dopo',
  [DOCUMENTO_ELIMINA]: 'elimina',
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const documentLabel = (d: Pick<ConversationDocument, 'tipo' | 'tipoLibero'>): string =>
  d.tipo === 'altro' ? d.tipoLibero?.trim() || 'Documento' : capitalize(d.tipo);

export function listForModel(docs: ConversationDocument[]): string {
  if (!docs.length) return 'Nessun documento nella conversazione.';
  return docs
    .map(
      (d) =>
        `${d.numero}. ${documentLabel(d)} — ${d.azione} — modello: ${d.nomeFile ?? 'nessuno'} — ${d.paragrafi.length} paragrafi — ${d.registro.length} modifiche`,
    )
    .join('\n');
}

const line = (p: RtfParagraph) => `§${p.n}${p.modificabile ? '' : ' [sola lettura]'}${p.testo ? ' ' + p.testo : ''}`;

/** Paragrafi dal..al entro profile.maxChars; se non entrano tutti, da dove continuare. */
export function readForModel(d: ConversationDocument, profile: ContextProfile, from = 1, to?: number): string {
  const total = d.paragrafi.length;
  if (!total) return `Documento ${d.numero} (${documentLabel(d)}) vuoto: scrivilo con documento_inserisci_dopo e n = 0.`;
  const first = Math.max(1, from);
  const last = Math.min(total, to ?? total);
  if (first > last) return `Documento ${d.numero}: nessun paragrafo tra ${from} e ${to ?? total} (ne ha ${total}).`;
  const head = `Documento ${d.numero} (${documentLabel(d)}), ${total} paragrafi:`;
  const out = [head];
  let used = head.length;
  let n = first;
  for (; n <= last; n++) {
    let l = line(d.paragrafi[n - 1]!);
    if (used + l.length + 1 > profile.maxChars) {
      if (n > first) break;
      l = l.slice(0, Math.max(0, profile.maxChars - used - 2)) + '…';
    }
    out.push(l);
    used += l.length + 1;
  }
  if (n <= last) out.push(`… continua da §${n} (documento_leggi con doc ${d.numero} e dal ${n})`);
  return out.join('\n');
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function searchForModel(docs: ConversationDocument[], query: string): string {
  const q = fold(query.trim());
  const found: string[] = [];
  let more = false;
  for (const d of docs) {
    for (const p of d.paragrafi) {
      const at = fold(p.testo).indexOf(q);
      if (at < 0) continue;
      if (found.length === MAX_FOUND) {
        more = true;
        break;
      }
      const start = Math.max(0, at - 60);
      const excerpt = p.testo.slice(start, start + EXCERPT);
      found.push(`doc ${d.numero} §${p.n}: ${start > 0 ? '…' : ''}${excerpt}${start + EXCERPT < p.testo.length ? '…' : ''}`);
    }
    if (more) break;
  }
  if (!found.length) return `Nessun paragrafo contiene «${query.trim()}».`;
  if (more) found.push(`… altri risultati oltre i primi ${MAX_FOUND}: restringi la ricerca.`);
  return found.join('\n');
}

/** Parametri degli strumenti: errori come testo per il modello. */
export function intArg(args: Record<string, unknown>, name: string, opts: { required: boolean; min: number }): number | undefined {
  const v = args[name];
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw new Error(`parametro mancante: ${name}`);
    return undefined;
  }
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < opts.min || n > 100_000) throw new Error(`parametro ${name}: numero intero da ${opts.min} in su`);
  return n;
}

export function textArg(args: Record<string, unknown>, name: string, max: number): string {
  const v = args[name];
  if (typeof v !== 'string') throw new Error(`parametro mancante: ${name}`);
  if (v.length > max) throw new Error(`parametro ${name}: al massimo ${max} caratteri`);
  return v;
}
