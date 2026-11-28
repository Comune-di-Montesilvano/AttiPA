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
}

/** Caratteri massimi di un chunk (ordine di grandezza di un contesto di embedding comodo). */
export const MAX_CHUNK = 2000;

const HEADING_RE = /^(#{1,4})\s+(.+?)\s*$/;
const ARTICLE_RE = /^Art\.\s+(\S+)/;
const SEP = ' › ';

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
  let article: string | null = null;
  let articleHeading = '';
  let body: string[] = [];

  const flush = () => {
    const text = body.join('\n').trim();
    body = [];
    if (!text) return;
    const path = [part, section, articleHeading].filter(Boolean).join(SEP) || title;
    for (const piece of split(text)) chunks.push({ ordinal: chunks.length, heading: path, article, text: piece });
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
    if (level === 1) {
      title = text;
    } else if (level === 2) {
      part = text;
      section = '';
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
