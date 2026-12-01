import type { NormaScope } from '@attipa/shared-types';

/**
 * Passaggi di una norma per la ricerca: uno per articolo, articoli lunghi spezzati per comma.
 * Titoli come li scrivono docgen e normattiva-gateway: `#` documento, `##` Parte/Libro/Titolo/Capo,
 * `###` Sezione, `####` Art. N[-bis][ – titolo].
 */
export interface Chunk {
  ordinal: number;
  /** Percorso dei titoli: «Capo II › Sezione I › Art. 12 – Incentivi». */
  heading: string;
  /** «12», «12-bis», «unico»; null fuori dagli articoli. */
  article: string | null;
  text: string;
  /** Parte del documento: la ricerca predefinita guarda solo il `corpo`; `abrogato` mai. */
  scope: ChunkScope;
  /** Etichetta dell'allegato («II.14-bis», '' se senza numero); null fuori dagli allegati. */
  annex: string | null;
}

export type ChunkScope = NormaScope;
export const CHUNK_SCOPES: readonly ChunkScope[] = ['corpo', 'allegato', 'transitorie', 'abrogato'];

/** Da aumentare quando cambiano le regole: all'avvio i passaggi esistenti vengono rifatti. */
export const CHUNKER_VERSION = 3;

/** Caratteri massimi di un chunk (ordine di grandezza di un contesto di embedding comodo). */
export const MAX_CHUNK = 2000;

const HEADING_RE = /^(#{1,4})\s+(.+?)\s*$/;
const ARTICLE_RE = /^Art\.\s+(\S+)/;
const SEP = ' › ';
/** Titolo di un allegato: «Allegato II.14 – …»; gruppo 1 = etichetta. */
export const ANNEX_HEADING_RE = /^Allegato\b\s*(.*?)(?:\s+[–—]\s.*)?$/i;
/** Massimo della colonna `document_chunks.annex`. */
const ANNEX_MAX = 32;

/** Etichetta da un titolo «Allegato X – titolo» («I.1», «CODICE CIVILE», «» se assente); null se non è un allegato. */
export function annexLabel(title: string): string | null {
  const m = ANNEX_HEADING_RE.exec(title);
  return m ? (m[1] ?? '').trim().slice(0, ANNEX_MAX).trimEnd() : null;
}
const TRANSITORY_RE = /\b(disposizion[ei]|norm[ae])\s+(transitori|finali)|\babrogazion|\bnorme\s+abrogate\b/i;
/** Rimandi alle note finali di Normattiva: «((63))», «(4)». */
const NOTE_REF_RE = /\(\(\d+\)\)|\(\d+\)/g;

/** Articolo che contiene solo la nota di abrogazione: «((ARTICOLO ABROGATO DAL …))». */
function isRepealed(text: string): boolean {
  const t = text.replace(NOTE_REF_RE, '').trim();
  // Una sola nota: nessuna chiusura «))» prima di quella finale.
  return t.length < 400 && t.startsWith('((') && t.endsWith('))') && /abrogat/i.test(t) && !t.slice(0, -2).includes('))');
}

/** Frasi di un paragrafo troppo lungo; una frase oltre il limite si taglia a misura. */
function sentences(para: string): string[] {
  const out: string[] = [];
  for (const s of para.split(/(?<=[.;:])\s+/)) {
    for (let i = 0; i < s.length; i += MAX_CHUNK) out.push(s.slice(i, i + MAX_CHUNK));
  }
  return out;
}

/** Testo diviso in pezzi ≤ MAX_CHUNK, al confine dei paragrafi (poi delle frasi). */
function split(text: string): string[] {
  const pieces: string[] = [];
  let cur = '';
  const push = (part: string, glue: string) => {
    if (cur && cur.length + glue.length + part.length > MAX_CHUNK) {
      pieces.push(cur);
      cur = '';
    }
    cur = cur ? cur + glue + part : part;
  };
  for (const para of text.split(/\n{2,}/)) {
    if (para.length <= MAX_CHUNK) {
      push(para, '\n\n');
      continue;
    }
    if (cur) pieces.push(cur);
    cur = '';
    for (const s of sentences(para)) push(s, ' ');
    pieces.push(cur);
    cur = '';
  }
  if (cur) pieces.push(cur);
  return pieces;
}

export function chunkMarkdown(md: string): Chunk[] {
  const chunks: Chunk[] = [];
  let title = '';
  let part = '';
  let section = '';
  let annex: string | null = null;
  let article: string | null = null;
  let articleHeading = '';
  let body: string[] = [];

  const flush = () => {
    const text = body.join('\n').trim();
    body = [];
    if (!text) return;
    const path = [part, section, articleHeading].filter(Boolean).join(SEP) || title;
    // Rubrica se c'è, altrimenti il titolo più interno: «Art. 224» senza rubrica prende quello della parte.
    const rubric = articleHeading.includes(' – ') ? articleHeading : section || part;
    const base: ChunkScope = annex !== null ? 'allegato' : TRANSITORY_RE.test(rubric) ? 'transitorie' : 'corpo';
    for (const piece of split(text)) {
      chunks.push({ ordinal: chunks.length, heading: path, article, text: piece, scope: isRepealed(piece) ? 'abrogato' : base, annex });
    }
  };

  for (const line of md.split('\n')) {
    const h = HEADING_RE.exec(line);
    if (!h) {
      body.push(line);
      continue;
    }
    flush();
    const level = h[1]!.length;
    const text = h[2]!;
    const a = level === 2 || level === 3 ? annexLabel(text) : null;
    if (level === 1) {
      title = text;
    } else if (a !== null) {
      // Allegato: il percorso riparte, non eredita la parte del corpo.
      annex = a;
      part = text;
      section = '';
    } else if (level === 2) {
      part = text;
      section = '';
      annex = null;
    } else if (level === 3) {
      section = text;
    }
    if (level === 4) {
      articleHeading = text;
      article = ARTICLE_RE.exec(text)?.[1] ?? null;
    } else {
      articleHeading = '';
      article = null;
    }
  }
  flush();
  return chunks;
}
