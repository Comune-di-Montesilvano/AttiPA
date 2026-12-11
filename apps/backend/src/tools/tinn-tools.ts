import type { TinnQueryDef, TinnQueryResult, TinnViews } from '../tinn/tinn.service.js';
import type { NotaCapitolo } from '@attipa/shared-types';
import type { ChapterRef } from '../fonti/chapter-notes.service.js';
import type { ToolDefinition } from '../llm/llm.types.js';

export const TINN_INFO_TOOL = 'tinn_info';
export const TINN_SQL_TOOL = 'tinn_sql';
const QUERY_PREFIX = 'tinn_';

/** Righe e caratteri massimi passati al modello per un risultato (≈ 9.000 token su un contesto di 262.144). */
export const MAX_ROWS_TO_MODEL = 200;
export const MAX_CHARS_TO_MODEL = 30_000;

export function toolNameForQuery(query: string): string {
  return `${QUERY_PREFIX}${query}`;
}

export function queryForToolName(tool: string): string | null {
  return tool.startsWith(QUERY_PREFIX) && tool !== TINN_INFO_TOOL && tool !== TINN_SQL_TOOL
    ? tool.slice(QUERY_PREFIX.length)
    : null;
}

/** Descrizione di tinn_sql: quando usarlo, dialetto, viste con regole e colonne. */
export function sqlToolDescription(views: TinnViews): string {
  return [
    'SQL libero (una SELECT) sulle viste del DB Tinn, per domande che le altre query tinn_* non coprono',
    '(totali, confronti tra anni, raggruppamenti, collegamenti). Le viste hanno già le regole di calcolo:',
    'non ricalcolare importi. Sempre WHERE su ESERCIZIO e LIMIT.',
    views.dialect,
    'Viste:',
    ...views.views.map((v) => `${v.name}: ${v.description.replace(/\s*\n\s*/g, ' ')}\n  Colonne: ${v.columns.join(', ')}`),
  ].join('\n');
}

/** Strumenti per il modello: data del backup, una funzione per query della whitelist, SQL sulle viste se ci sono. */
export function tinnTools(queries: TinnQueryDef[], views?: TinnViews | null): ToolDefinition[] {
  return [
    {
      name: TINN_INFO_TOOL,
      description: 'Data del backup del DB Tinn in uso e momento del ripristino.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
    ...queries.map((q) => ({
      name: toolNameForQuery(q.name),
      description: q.description || q.name,
      parameters: {
        type: 'object' as const,
        properties: Object.fromEntries(q.params.map((p) => [p.name, { type: p.type }])),
        required: q.params.map((p) => p.name),
      },
    })),
    ...(views?.views.length
      ? [
          {
            name: TINN_SQL_TOOL,
            description: sqlToolDescription(views),
            parameters: { type: 'object' as const, properties: { sql: { type: 'string' as const } }, required: ['sql'] },
          },
        ]
      : []),
  ];
}

/**
 * Argomenti del modello → parametri della query. I modelli piccoli passano spesso i numeri
 * come stringhe ("2026"): si convertono; tutto il resto è un errore restituito al modello.
 */
export function coerceParams(def: TinnQueryDef, args: Record<string, unknown>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const p of def.params) {
    const v = args[p.name];
    if (v === undefined || v === null || v === '') throw new Error(`parametro mancante: ${p.name}`);
    if (p.type === 'number') {
      const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.replace(',', '.')) : NaN;
      if (!Number.isFinite(n)) throw new Error(`parametro ${p.name}: numero atteso, ricevuto ${JSON.stringify(v)}`);
      out[p.name] = n;
    } else {
      if (typeof v !== 'string' && typeof v !== 'number') throw new Error(`parametro ${p.name}: testo atteso`);
      out[p.name] = String(v);
    }
  }
  return out;
}

/** Risultato in JSON compatto per il modello, entro MAX_ROWS/MAX_CHARS, con l'indicazione del taglio. */
export function resultForModel(r: TinnQueryResult, notes: NotaCapitolo[] = []): string {
  // Note dell'ente in testa: prevalgono sulle regole generali e non si perdono quando le righe si accorciano.
  const noteEnte = notes.length
    ? {
        note_ente: notes.map((n) => ({
          capitolo: `${n.tipo} ${n.capitolo}${n.articolo === null ? '' : `/${n.articolo}`}`,
          dal: n.validFrom,
          nota: n.testo,
        })),
      }
    : {};
  let rows = r.rows.slice(0, MAX_ROWS_TO_MODEL);
  // cerca_capitoli: TROVATI = capitoli trovati in tutto; la query ne mostra al più 100, per disponibile. Avviso in testa:
  // il modello tendeva a concludere sui primi mostrati (il capitolo pertinente, con meno disponibile, restava fuori).
  const ti = r.columns.indexOf('TROVATI');
  const found = ti >= 0 ? Number(r.rows[0]?.[ti]) : NaN;
  const cut =
    Number.isFinite(found) && found > r.rows.length
      ? `Ricerca tagliata: trovati ${found}, mostrati ${r.rows.length} (i primi per disponibile). Il capitolo pertinente può essere tra gli esclusi: restringi con le radici specifiche dell'oggetto prima di concludere.`
      : '';
  const encode = () => {
    const partial =
      rows.length < r.rows.length || r.truncated
        ? `Risultato parziale: mostrate ${rows.length} righe di ${r.rows.length}${r.truncated ? '+' : ''}. Restringi i parametri per vedere il resto.`
        : '';
    const note = [cut, partial].filter(Boolean).join(' ');
    // L'avviso in testa: il modello lo legge prima delle righe.
    return JSON.stringify({ ...noteEnte, ...(cut ? { note } : {}), columns: r.columns, rows, shown: rows.length, ...(!cut && note ? { note } : {}) });
  };
  let text = encode();
  while (text.length > MAX_CHARS_TO_MODEL && rows.length > 1) {
    rows = rows.slice(0, Math.max(1, Math.floor(rows.length / 2)));
    text = encode();
  }
  return text;
}

const ENTRATA_TOOL = /accertament|reversal/;
const ENTRATA_VIEW = /\b(ACCERTAMENTI|REVERSALI)\b/i;
const CAP = /^(\d+)\/(\d+)$/;
/** «CAP. E 30901», «CAP.E 30901», «CAP E. 30901»: entrata a cui è vincolato un capitolo di spesa. */
const CAP_E = /CAP\.?\s*E\.?\s*(\d{4,7})/gi;

const intOrNull = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isInteger(n) ? n : null;
};

/** Capitoli citati da uno strumento Tinn (parametri, righe, entrate vincolate nelle descrizioni), per le note dell'ente. */
export function chapterRefs(tool: string, args: Record<string, unknown>, r: TinnQueryResult): ChapterRef[] {
  const sql = typeof args.sql === 'string' ? args.sql : '';
  const tipo: 'S' | 'E' = ENTRATA_TOOL.test(tool) || ENTRATA_VIEW.test(sql) ? 'E' : 'S';
  const refs = new Map<string, ChapterRef>();
  const add = (t: 'S' | 'E', capitolo: number | null, articolo: number | null) => {
    if (capitolo !== null && capitolo > 0) refs.set(`${t}|${capitolo}|${articolo}`, { tipo: t, capitolo, articolo });
  };
  const col = (name: string) => r.columns.indexOf(name);
  const [iCap, iCapitolo, iArticolo, iTipo, iDescr] = ['CAP', 'CAPITOLO', 'ARTICOLO', 'TIPO', 'DESCRIZIONE'].map(col);
  if (!r.rows.length) add(tipo, intOrNull(args.CAPITOLO), intOrNull(args.ARTICOLO));
  for (const row of r.rows) {
    const t = iTipo >= 0 && (row[iTipo] === 'S' || row[iTipo] === 'E') ? (row[iTipo] as 'S' | 'E') : tipo;
    const m = iCap >= 0 && typeof row[iCap] === 'string' ? CAP.exec(row[iCap]) : null;
    if (m) add(t, Number(m[1]), Number(m[2]));
    else if (iCapitolo >= 0) add(t, intOrNull(row[iCapitolo]), iArticolo >= 0 ? intOrNull(row[iArticolo]) : null);
    if (iDescr >= 0 && typeof row[iDescr] === 'string') {
      for (const e of row[iDescr].matchAll(CAP_E)) add('E', Number(e[1]), null);
    }
  }
  return [...refs.values()];
}
