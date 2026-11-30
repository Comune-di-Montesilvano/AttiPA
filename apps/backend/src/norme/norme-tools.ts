import type { NormaArticle, NormaSearchHit } from '@attipa/shared-types';
import type { ToolDefinition } from '../llm/llm.types.js';
import { MAX_CHARS_TO_MODEL } from '../tools/tinn-tools.js';

export const NORME_CERCA = 'norme_cerca';
export const NORME_ARTICOLO = 'norme_articolo';
export const NORME_PREFIX = 'norme_';
/** Passaggi restituiti da norme_cerca. */
export const SEARCH_LIMIT = 8;
/** Caratteri massimi di un passaggio nei risultati: 8 × 1.500 resta sotto MAX_CHARS_TO_MODEL. */
export const PASSAGE_CHARS = 1500;
/** Titoli lunghi (decreti omnibus) accorciati nei risultati. */
const TITLE_CHARS = 300;
export const SEARCH_KINDS = ['legge', 'regolamento', 'piano'] as const;

export const NORMATTIVA_NOTICE = 'Testi delle leggi da Normattiva: non ufficiali, fa fede la Gazzetta Ufficiale.';

const DATE_HELP = 'Data dell\'atto (GG/MM/AAAA o AAAA-MM-GG): si usa la versione vigente a quella data. Assente = oggi.';

export const NORME_TOOLS: ToolDefinition[] = [
  {
    name: NORME_CERCA,
    description:
      'Cerca nelle leggi (da Normattiva), nei regolamenti e nei piani dell\'ente (PIAO, DUP) i passaggi pertinenti a una domanda. ' +
      'Restituisce fino a 8 passaggi con documento, estremi, articolo e testo (eventualmente tagliato: per il testo intero usa norme_articolo).',
    parameters: {
      type: 'object',
      properties: {
        domanda: { type: 'string', description: 'Cosa cercare, in parole (es. «incentivi funzioni tecniche»).' },
        data: { type: 'string', description: DATE_HELP },
        tipo: { type: 'string', description: 'Solo «legge», solo «regolamento» o solo «piano» (PIAO, DUP). Assente = tutti.', enum: [...SEARCH_KINDS] },
      },
      required: ['domanda'],
    },
  },
  {
    name: NORME_ARTICOLO,
    description: 'Testo completo di un articolo vigente di una legge o di un regolamento dell\'ente.',
    parameters: {
      type: 'object',
      properties: {
        documento: { type: 'string', description: 'Estremi, titolo (es. «D.Lgs. 36/2023», «regolamento incentivi») o id restituito da norme_cerca.' },
        articolo: { type: 'string', description: 'Numero dell\'articolo (es. «50», «12-bis»).' },
        data: { type: 'string', description: DATE_HELP },
      },
      required: ['documento', 'articolo'],
    },
  },
];

const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max).trimEnd()}…` : s);

const matchLabel = (m: NormaSearchHit['matchedBy']): string =>
  m.includes('parole')
    ? m.includes('significato')
      ? 'parole e significato'
      : 'parole'
    : 'solo significato: il passaggio non contiene le parole cercate, verificarne la pertinenza';

/** Risultato di norme_cerca per il modello, in JSON entro MAX_CHARS_TO_MODEL. */
export function searchForModel(hits: NormaSearchHit[], extraNote?: string): string {
  let passage = PASSAGE_CHARS;
  let shown = hits;
  let text = JSON.stringify(searchBody(shown, passage, extraNote));
  while (text.length > MAX_CHARS_TO_MODEL && shown.length > 0) {
    if (passage > 200) passage = Math.floor(passage * 0.75);
    else shown = shown.slice(0, -1);
    text = JSON.stringify(searchBody(shown, passage, extraNote));
  }
  return text;
}

function searchBody(hits: NormaSearchHit[], passage: number, extraNote?: string): Record<string, unknown> {
  const risultati = hits.map((h) => ({
    id: h.documentId,
    documento: cut(h.title, TITLE_CHARS),
    estremi: h.reference,
    tipo: h.kind,
    articolo: h.article,
    rubrica: h.heading,
    vigente_dal: h.validFrom,
    corrispondenza: matchLabel(h.matchedBy),
    testo: cut(h.text, passage),
  }));
  const notes: string[] = extraNote ? [extraNote] : [];
  if (hits.length === 0 && !extraNote) notes.push('Nessun passaggio trovato: riformulare la domanda o dire che le norme caricate non trattano l\'argomento.');
  if (hits.some((h) => h.text.length > passage)) notes.push('Alcuni testi sono tagliati: per l\'articolo intero usare norme_articolo.');
  return {
    risultati,
    ...(notes.length ? { nota: notes.join(' ') } : {}),
    ...(hits.some((h) => h.source === 'normattiva') ? { avviso: NORMATTIVA_NOTICE } : {}),
  };
}

/** Risultato di norme_articolo per il modello, in JSON entro MAX_CHARS_TO_MODEL. */
export function articleForModel(a: NormaArticle): string {
  let max = MAX_CHARS_TO_MODEL - 1500;
  let text = JSON.stringify(articleBody(a, max));
  while (text.length > MAX_CHARS_TO_MODEL && max > 0) {
    max = Math.max(0, max - (text.length - MAX_CHARS_TO_MODEL) - 100);
    text = JSON.stringify(articleBody(a, max));
  }
  return text;
}

function articleBody(a: NormaArticle, maxText: number): Record<string, unknown> {
  const tagliato = a.text.length > maxText;
  const notes = [...(a.note ? [a.note] : []), ...(tagliato ? [`Articolo molto lungo: testo tagliato a ${maxText} caratteri.`] : [])];
  return {
    id: a.documentId,
    documento: cut(a.title, TITLE_CHARS),
    estremi: a.reference,
    tipo: a.kind,
    articolo: a.article,
    rubrica: a.heading,
    vigente_dal: a.validFrom,
    testo: cut(a.text, maxText),
    ...(notes.length ? { nota: notes.join(' ') } : {}),
    ...(a.source === 'normattiva' ? { avviso: NORMATTIVA_NOTICE } : {}),
  };
}
