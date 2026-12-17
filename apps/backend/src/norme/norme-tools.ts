import { LAW_AREAS, NORMATTIVA_NOTICE, type ContextProfile, type NormaArticle, type NormaSearchHit, type NormaSearchResult } from '@attipa/shared-types';
import type { LawCatalogEntry } from '@attipa/shared-types';
import type { ToolDefinition } from '../llm/llm.types.js';
import { amendedTargets, amendmentNote, linkedCommi, updatingCommi, updatingNote } from './amendments.js';
import { excerpt, pages, splitCommi } from './excerpt.js';
import { renderOutline, type OutlineNode } from './outline.js';

export const NORME_CERCA = 'norme_cerca';
export const NORME_ARTICOLO = 'norme_articolo';
export const NORME_INDICE = 'norme_indice';
export const NORME_ELENCO = 'norme_elenco';
/** Unico strumento che scrive: scarica una legge da Normattiva (solo estremi o poche parole del titolo). */
export const NORMATTIVA_SCARICA = 'normattiva_scarica';
export const ESTREMI_MAX = 120;
export const NORME_PREFIX = 'norme_';
export const SEARCH_KINDS = ['legge', 'regolamento', 'piano'] as const;
export const INCLUDE = ['allegati', 'transitorie'] as const;
/** Leggi massime nel perimetro di una ricerca. */
export const MAX_LAWS = 10;
/** Titoli lunghi (decreti omnibus) accorciati. */
const TITLE_CHARS = 150;
const HEADING_CHARS = 200;
/** Caratteri riservati ai metadati di norme_articolo (titolo, estremi, note, avviso). */
const ARTICLE_META = 800;
/** Massimo di norme_indice senza sezione, avviso compreso. */
const OUTLINE_TOP = 2000;
const OUTLINE_META = 700;
/** Inizio di ogni comma nell'elenco dei commi di un articolo lungo. */
const COMMA_HEAD = 100;
const LIST_TITLE = 60;
/** Nota del servizio (altre numerazioni dello stesso articolo) al più così lunga. */
const NOTE_CHARS = 500;
/** Pagina minima di un articolo letto a parti. */
const MIN_PAGE = 200;

const DATE_HELP =
  'Data dell\'atto (GG/MM/AAAA o AAAA-MM-GG): si usa la versione vigente a quella data. Assente = oggi. Serve per i regolamenti dell\'ente; le leggi sono al testo vigente oggi.';

export const NORME_TOOLS: ToolDefinition[] = [
  {
    name: NORME_CERCA,
    description:
      'Cerca nelle leggi (da Normattiva), nei regolamenti e nei piani dell\'ente (PIAO, DUP) i passaggi pertinenti a una domanda. ' +
      'Restituisce estratti brevi con documento, articolo e comma: per il testo usare norme_articolo. ' +
      'Di base cerca solo nel corpo delle leggi; allegati e norme transitorie solo con «includi», quando servono.',
    parameters: {
      type: 'object',
      properties: {
        domanda: { type: 'string', description: 'Cosa cercare, in parole (es. «incentivi funzioni tecniche»).' },
        data: { type: 'string', description: DATE_HELP },
        tipo: { type: 'string', description: 'Solo «legge», solo «regolamento» o solo «piano» (PIAO, DUP). Assente = tutti.', enum: [...SEARCH_KINDS] },
        leggi: {
          type: 'array',
          items: { type: 'string' },
          description: `Limita la ricerca a questi documenti (estremi, titolo o id da norme_elenco), al massimo ${MAX_LAWS}.`,
        },
        includi: {
          type: 'array',
          items: { type: 'string', enum: [...INCLUDE] },
          description: 'Parti da cercare oltre al corpo: «allegati», «transitorie» (disposizioni transitorie e finali).',
        },
      },
      required: ['domanda'],
    },
  },
  {
    name: NORME_ARTICOLO,
    description:
      'Testo di un articolo vigente di una legge o di un regolamento dell\'ente. Articolo lungo: prima l\'elenco dei commi, ' +
      'poi il comma con «comma» o il testo a pezzi con «parte». Articoli degli allegati con «allegato».',
    parameters: {
      type: 'object',
      properties: {
        documento: { type: 'string', description: 'Estremi, titolo (es. «D.Lgs. 36/2023», «regolamento incentivi») o id restituito da norme_cerca.' },
        articolo: { type: 'string', description: 'Numero dell\'articolo (es. «50», «12-bis»).' },
        allegato: { type: 'string', description: 'Etichetta dell\'allegato (es. «II.14»). Assente = corpo del documento.' },
        comma: { type: 'string', description: 'Solo questo comma (es. «3», «2-bis»).' },
        parte: { type: 'integer', description: 'Pezzo del testo da leggere (1, 2, …), per gli articoli lunghi.' },
        data: { type: 'string', description: DATE_HELP },
      },
      required: ['documento', 'articolo'],
    },
  },
  {
    name: NORME_INDICE,
    description:
      'Struttura di una legge o di un regolamento: parti, titoli e allegati con il numero di articoli, senza testo. ' +
      'Con «sezione» (etichetta di allegato o parole del titolo) il contenuto di quella parte fino agli articoli.',
    parameters: {
      type: 'object',
      properties: {
        documento: { type: 'string', description: 'Estremi, titolo o id del documento.' },
        sezione: { type: 'string', description: 'Etichetta di allegato (es. «II.14») o parole del titolo di una parte.' },
      },
      required: ['documento'],
    },
  },
  {
    name: NORME_ELENCO,
    description: 'Elenco delle leggi, dei regolamenti e dei piani disponibili (id | estremi | titolo), 25 per pagina.',
    parameters: {
      type: 'object',
      properties: {
        testo: { type: 'string', description: 'Parole del titolo o degli estremi.' },
        tipo: { type: 'string', description: 'Solo «legge», «regolamento» o «piano».', enum: [...SEARCH_KINDS] },
        area: { type: 'string', description: 'Solo le leggi del catalogo di questa materia.', enum: LAW_AREAS.map((a) => a.value) },
        anche_da_scaricare: { type: 'boolean', description: 'Aggiunge le leggi del catalogo non ancora scaricate (con normattiva_scarica).' },
        pagina: { type: 'integer', description: 'Pagina (1, 2, …). Assente = 1.' },
      },
      required: [],
    },
  },
  {
    name: NORMATTIVA_SCARICA,
    description:
      'Scarica da Normattiva una legge statale che manca (norme_elenco non la trova). Solo estremi («d.lgs. 152/2006», «legge 7 agosto 1990, n. 241», URN) o al più 6 parole del titolo: mai testo della pratica, nomi o importi.',
    parameters: {
      type: 'object',
      properties: { estremi: { type: 'string', description: 'Estremi dell\'atto, URN o poche parole del titolo.' } },
      required: ['estremi'],
    },
  },
];

const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max).trimEnd()}…` : s);

const matchLabel = (m: NormaSearchHit['matchedBy']): string => {
  const meaning = m.includes('significato');
  if (m.includes('parole')) return meaning ? 'parole e significato' : 'parole';
  if (m.includes('alcune parole')) {
    return `alcune parole${meaning ? ' e significato' : ''}: nessun passaggio con tutte le parole cercate, verificarne la pertinenza`;
  }
  return 'solo significato: il passaggio non contiene le parole cercate, verificarne la pertinenza';
};

/** Risultato di norme_cerca: estratti entro il profilo, note su quello che è rimasto fuori. */
export function searchForModel(res: NormaSearchResult, query: string, profile: ContextProfile, extraNote?: string, scoped = false): string {
  const risultati = res.hits.map((h) => {
    const e = excerpt(h.text, query, profile.excerptChars);
    const modifica = amendedTargets(h.text);
    return {
      id: h.documentId,
      documento: cut(h.title, TITLE_CHARS),
      estremi: h.reference,
      tipo: h.kind,
      articolo: h.article,
      ...(e.comma ? { comma: e.comma } : {}),
      ...(h.annex !== null ? { allegato: h.annex } : {}),
      rubrica: cut(h.heading, HEADING_CHARS),
      corrispondenza: matchLabel(h.matchedBy),
      estratto: e.text,
      ...(modifica.length ? { modifica } : {}),
    };
  });
  const notes: string[] = extraNote ? [extraNote] : [];
  if (risultati.some((r) => r.modifica)) {
    notes.push(
      "Risultati con «modifica»: testo che cambia un'altra norma, non la regola vigente; leggere con norme_articolo il testo vigente dell'articolo modificato.",
    );
  }
  if (res.hits.length === 0 && !extraNote) notes.push('Nessun passaggio trovato: riformulare la domanda o dire che le norme caricate non trattano l\'argomento.');
  if (res.hits.length) notes.push('Estratti: per il testo usare norme_articolo (con «allegato» se indicato), per la struttura norme_indice.');
  if (res.alsoIn.length) {
    notes.push(`Altri passaggi pertinenti, trovato anche in: ${res.alsoIn.map((d) => `${cut(d.title, 80)} (${d.reference}): ${d.count}`).join('; ')}. ${
        scoped ? 'Per vederli: una domanda più precisa o norme_articolo / norme_indice.' : 'Per vederli: «leggi».'
      }`);
  }
  if (res.excluded.allegato) notes.push(`${res.excluded.allegato} passaggi pertinenti negli allegati: per vederli includi ["allegati"].`);
  if (res.excluded.transitorie) notes.push(`${res.excluded.transitorie} passaggi pertinenti nelle norme transitorie: per vederli includi ["transitorie"].`);
  const body = (n: number) => {
    const all = n < risultati.length ? [...notes, `${risultati.length - n} risultati tolti per stare nel limite di testo: una domanda più precisa o «leggi» li mostra.`] : notes;
    return {
      risultati: risultati.slice(0, n),
      ...(all.length ? { nota: all.join(' ') } : {}),
      ...(res.hits.slice(0, n).some((h) => h.source === 'normattiva') ? { avviso: NORMATTIVA_NOTICE } : {}),
    };
  };
  let n = risultati.length;
  let text = JSON.stringify(body(n));
  while (text.length > profile.maxChars && n > 0) text = JSON.stringify(body(--n));
  return text;
}

const articleMeta = (a: NormaArticle) => ({
  id: a.documentId,
  documento: cut(a.title, 300),
  estremi: a.reference,
  tipo: a.kind,
  articolo: a.article,
  ...(a.annex !== null ? { allegato: a.annex } : {}),
  rubrica: cut(a.heading, 300),
  vigente_dal: a.validFrom,
});

const normalizeComma = (c: string): string => c.trim().toLowerCase().replace(/\s+/g, '-');

/**
 * Risultato di norme_articolo entro il profilo: articolo intero, un comma, l'elenco dei commi o un
 * pezzo (`parte`). Comma o parte inesistenti → eccezione con il motivo.
 */
export function articleForModel(a: NormaArticle, profile: ContextProfile, opts: { comma?: string; parte?: number } = {}): string {
  const budget = Math.max(500, profile.maxChars - ARTICLE_META);
  const commi = splitCommi(a.text);
  const baseNotes = a.note ? [cut(a.note, NOTE_CHARS)] : [];
  let content = a.text;
  let comma: string | undefined;
  let linked: { comma: string; text: string }[] = [];
  if (opts.comma !== undefined) {
    const want = normalizeComma(opts.comma);
    const found = commi.find((c) => c.comma === want);
    if (!found) {
      const list = commi.map((c) => c.comma).filter(Boolean);
      throw new Error(`Il comma ${opts.comma} non c'è nell'art. ${a.article}${list.length ? `; commi: ${list.join(', ')}` : ': articolo senza commi numerati'}.`);
    }
    content = found.text;
    comma = found.comma;
    linked = linkedCommi(commi, found.comma);
  }
  const targets = amendedTargets(content);
  if (targets.length) baseNotes.push(amendmentNote(targets));
  const updates = updatingCommi(commi).filter((u) => comma === undefined || u.comma === comma || u.aggiorna.includes(comma));
  if (updates.length) baseNotes.push(updatingNote(updates));
  const avviso = a.source === 'normattiva' ? { avviso: NORMATTIVA_NOTICE } : {};
  const done = (extra: Record<string, unknown>, more: string[] = []) => {
    const notes = [...baseNotes, ...more];
    return JSON.stringify({ ...articleMeta(a), ...(comma ? { comma } : {}), ...extra, ...(notes.length ? { nota: notes.join(' ') } : {}), ...avviso });
  };
  if (linked.length) {
    // Comma con commi collegati (deroghe, importi aggiornati, «-bis»): insieme se entrano, altrimenti nominati.
    const names = linked.map((c) => c.comma).join(', ');
    if ((opts.parte ?? 1) === 1) {
      const withText = done(
        { testo: content, commi_collegati: linked.map((c) => ({ comma: c.comma, testo: c.text })) },
        [`Commi collegati al comma ${comma} (lo richiamano o lo integrano): ${names}. Leggerli prima di concludere: possono derogarlo o aggiornarlo.`],
      );
      if (withText.length <= profile.maxChars) return withText;
    }
    baseNotes.push(`Commi collegati al comma ${comma}: ${names}. Leggerli con «comma» prima di concludere: possono derogarlo o aggiornarlo.`);
  }
  const whole = done({ testo: content });
  if ((opts.parte ?? 1) === 1 && whole.length <= profile.maxChars) return whole;
  const partNote = (p: number, n: number) => `Testo lungo: parte ${p} di ${n}${p < n ? `; per il seguito «parte» ${p + 1}` : ''}.`;
  // Pagine misurate sul JSON (a capo e virgolette raddoppiano), uguali per ogni chiamata con lo stesso profilo.
  let size = budget;
  let parts = pages(content, size);
  for (let i = 0; i < 30; i++) {
    const worst = Math.max(...parts.map((t, j) => done({ testo: t }, [partNote(j + 1, parts.length)]).length));
    if (worst <= profile.maxChars || size <= MIN_PAGE) break;
    size = Math.max(MIN_PAGE, size - (worst - profile.maxChars) - 20);
    parts = pages(content, size);
  }
  const numbered = commi.filter((c) => c.comma);
  if (opts.parte === undefined && comma === undefined && numbered.length >= 2) {
    const note = `Articolo lungo (${a.text.length} caratteri): leggere un comma con «comma» oppure il testo a pezzi con «parte» (1–${parts.length}).`;
    const list = commi.map((c) => ({ comma: c.comma || 'premessa', inizio: cut(c.text.replace(/\s+/g, ' '), COMMA_HEAD) }));
    let n = list.length;
    let text = done({ commi: list }, [note]);
    while (text.length > profile.maxChars && n > 1) text = done({ commi: list.slice(0, --n) }, [note]);
    return text;
  }
  const p = opts.parte ?? 1;
  if (p > parts.length) throw new Error(`La parte ${p} non c'è: il testo ha ${parts.length} parti.`);
  return done({ testo: parts[p - 1] }, [partNote(p, parts.length)]);
}

/** Risultato di norme_indice: primo livello sotto OUTLINE_TOP caratteri, una sezione entro il profilo. */
export function outlineForModel(
  doc: { id: string; title: string; reference: string; source: string },
  nodes: OutlineNode[],
  section: string | undefined,
  profile: ContextProfile,
): string {
  const max = (section ? profile.maxChars : Math.min(OUTLINE_TOP, profile.maxChars)) - OUTLINE_META;
  return JSON.stringify({
    id: doc.id,
    documento: cut(doc.title, TITLE_CHARS),
    estremi: doc.reference,
    indice: renderOutline(nodes, section, max),
    nota: section
      ? 'Per il testo: norme_articolo con documento, articolo e, se è un allegato, «allegato».'
      : 'Per il contenuto di una parte o di un allegato: norme_indice con «sezione» (es. etichetta «II.14»).',
    ...(doc.source === 'normattiva' ? { avviso: NORMATTIVA_NOTICE } : {}),
  });
}

/** Risultato di norme_elenco: righe «id | estremi | titolo». */
export function listForModel(rows: { id: string; reference: string; title: string }[], total: number, page: number, perPage: number): string {
  const rest = total - (page - 1) * perPage - rows.length;
  const nota = total === 0 ? 'Nessun documento corrisponde.' : rest > 0 ? `${rest} altri: restringere con «testo» o «tipo», oppure «pagina» ${page + 1}.` : undefined;
  return JSON.stringify({
    documenti: rows.map((r) => `${r.id} | ${r.reference || '—'} | ${cut(r.title, LIST_TITLE)}`),
    pagina: page,
    totale: total,
    ...(nota ? { nota } : {}),
  });
}

/** Conteggi per area delle leggi presenti (voce del catalogo per URN); fuori catalogo in «altre». */
export function areasForModel(
  present: { kind: string; urn: string | null }[],
  catalog: readonly LawCatalogEntry[],
  missing: boolean,
): string {
  const byUrn = new Map(catalog.map((e) => [e.urn.toLowerCase(), e]));
  const have = new Set<string>();
  let altre = 0;
  for (const d of present) {
    if (d.kind !== 'legge') continue;
    const e = d.urn ? byUrn.get(d.urn.toLowerCase()) : undefined;
    if (e) have.add(e.key);
    else altre++;
  }
  const aree = LAW_AREAS.flatMap((a) => {
    const entries = catalog.filter((e) => e.aree.includes(a.value));
    const n = entries.filter((e) => have.has(e.key)).length;
    const todo = entries.length - n;
    if (!n && !(missing && todo)) return [];
    return [`${a.label}: ${n}${missing && todo ? ` (${todo} da scaricare)` : ''}`];
  });
  return JSON.stringify({
    aree,
    altre_leggi: altre,
    regolamenti: present.filter((d) => d.kind === 'regolamento').length,
    piani: present.filter((d) => d.kind === 'piano').length,
    nota: 'Dettaglio con «area» (valori: ' + LAW_AREAS.map((a) => a.value).join(', ') + ') o «testo».',
  });
}

/** Voci del catalogo non ancora presenti, per anche_da_scaricare. */
export function missingForModel(entries: readonly LawCatalogEntry[]): string[] {
  return entries.map((e) => `da scaricare | ${e.estremi} | ${cut(e.titolo, LIST_TITLE)}`);
}

