import type { NormaArticle, NormaSearchHit } from '@attipa/shared-types';
import type { ToolDefinition } from '../llm/llm.types.js';

export const NORME_CERCA = 'norme_cerca';
export const NORME_ARTICOLO = 'norme_articolo';
export const NORME_PREFIX = 'norme_';
/** Passaggi restituiti da norme_cerca. */
export const SEARCH_LIMIT = 8;
/** Caratteri massimi di un passaggio nei risultati: 8 × 1.500 resta sotto MAX_CHARS_TO_MODEL. */
export const PASSAGE_CHARS = 1500;
export const SEARCH_KINDS = ['legge', 'regolamento'] as const;

export const NORMATTIVA_NOTICE = 'Testi delle leggi da Normattiva: non ufficiali, fa fede la Gazzetta Ufficiale.';

const DATE_HELP = 'Data dell\'atto (GG/MM/AAAA o AAAA-MM-GG): si usa la versione vigente a quella data. Assente = oggi.';

export const NORME_TOOLS: ToolDefinition[] = [
  {
    name: NORME_CERCA,
    description:
      'Cerca nelle leggi (da Normattiva) e nei regolamenti dell\'ente i passaggi pertinenti a una domanda. ' +
      'Restituisce fino a 8 passaggi con documento, estremi, articolo e testo (eventualmente tagliato: per il testo intero usa norme_articolo).',
    parameters: {
      type: 'object',
      properties: {
        domanda: { type: 'string', description: 'Cosa cercare, in parole (es. «incentivi funzioni tecniche»).' },
        data: { type: 'string', description: DATE_HELP },
        tipo: { type: 'string', description: 'Solo «legge» o solo «regolamento». Assente = entrambi.', enum: [...SEARCH_KINDS] },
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
        documento: { type: 'string', description: 'Estremi o titolo (es. «D.Lgs. 36/2023», «regolamento incentivi»).' },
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

/** Risultato di norme_cerca per il modello. */
export function searchForModel(hits: NormaSearchHit[]): Record<string, unknown> {
  const risultati = hits.map((h) => ({
    documento: h.title,
    estremi: h.reference,
    tipo: h.kind,
    articolo: h.article,
    rubrica: h.heading,
    vigente_dal: h.validFrom,
    corrispondenza: matchLabel(h.matchedBy),
    testo: cut(h.text, PASSAGE_CHARS),
  }));
  const notes: string[] = [];
  if (hits.length === 0) notes.push('Nessun passaggio trovato: riformulare la domanda o dire che le norme caricate non trattano l\'argomento.');
  if (hits.some((h) => h.text.length > PASSAGE_CHARS)) notes.push('Alcuni testi sono tagliati: per l\'articolo intero usare norme_articolo.');
  return {
    risultati,
    ...(notes.length ? { nota: notes.join(' ') } : {}),
    ...(hits.some((h) => h.source === 'normattiva') ? { avviso: NORMATTIVA_NOTICE } : {}),
  };
}

/** Risultato di norme_articolo per il modello, con il testo entro `maxText` caratteri. */
export function articleForModel(a: NormaArticle, maxText: number): Record<string, unknown> {
  const tagliato = a.text.length > maxText;
  return {
    documento: a.title,
    estremi: a.reference,
    tipo: a.kind,
    articolo: a.article,
    rubrica: a.heading,
    vigente_dal: a.validFrom,
    testo: cut(a.text, maxText),
    ...(tagliato ? { nota: `Articolo molto lungo: testo tagliato a ${maxText} caratteri.` } : {}),
    ...(a.source === 'normattiva' ? { avviso: NORMATTIVA_NOTICE } : {}),
  };
}
