/**
 * Estratti, commi e pagine dei testi delle norme: quello che arriva al modello è un pezzo, non
 * l'articolo intero. Funzioni pure, senza database.
 */

const COMMA_RE = /^(\d+(?:-[a-z]+)?)\.\s/;
const WORD_RE = /[^\p{L}\p{N}]+/u;
/** Lettere confrontate per parola: «regolarità» e «regolare» coincidono. */
const STEM = 5;

interface Para {
  start: number;
  text: string;
}

function paragraphs(text: string): Para[] {
  const out: Para[] = [];
  const re = /\n{2,}/g;
  let start = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push({ start, text: text.slice(start, m.index) });
    start = m.index + m[0].length;
  }
  out.push({ start, text: text.slice(start) });
  return out;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Radici delle parole della domanda (almeno 4 lettere), senza doppioni. */
function stems(query: string): RegExp[] {
  const seen = new Set<string>();
  for (const w of query.toLowerCase().split(WORD_RE)) if (w.length >= 4) seen.add(w.slice(0, STEM));
  return [...seen].map((s) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(s)}`, 'iu'));
}

/** Numero del comma in cui cade la posizione `at`; null se il testo non ha commi numerati prima. */
function commaAt(paras: Para[], at: number): string | null {
  let comma: string | null = null;
  for (const p of paras) {
    if (p.start > at) break;
    const m = COMMA_RE.exec(p.text);
    if (m) comma = m[1]!;
  }
  return comma;
}

/**
 * Finestra di al massimo `max` caratteri attorno alle parole cercate: nel paragrafo che ne contiene
 * di più (a pari merito il primo), dalla prima che compare. Nessuna parola trovata: inizio del testo.
 */
export function excerpt(text: string, query: string, max: number): { text: string; comma: string | null } {
  const paras = paragraphs(text);
  const res = stems(query);
  let best: { score: number; at: number } | null = null;
  for (const p of paras) {
    let score = 0;
    let first = Infinity;
    for (const re of res) {
      const m = re.exec(p.text);
      if (m) {
        score++;
        first = Math.min(first, p.start + m.index);
      }
    }
    if (score > 0 && (!best || score > best.score)) best = { score, at: first };
  }
  const at = best?.at ?? 0;
  const comma = commaAt(paras, at);
  if (text.length <= max) return { text, comma };
  const room = max - 2;
  let start = Math.max(0, Math.min(at - Math.floor(room / 3), text.length - room));
  if (start > 0) {
    const space = text.indexOf(' ', start);
    if (space !== -1 && space < at) start = space + 1;
  }
  let end = Math.min(text.length, start + room);
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > Math.max(start, at)) end = space;
  }
  const body = text.slice(start, end).trim();
  return { text: `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`, comma };
}

/** Commi di un articolo; il testo prima del comma 1 ha comma ''. Senza commi numerati: un solo elemento. */
export function splitCommi(text: string): { comma: string; text: string }[] {
  const out: { comma: string; parts: string[] }[] = [];
  for (const p of paragraphs(text)) {
    const m = COMMA_RE.exec(p.text);
    if (m || out.length === 0) out.push({ comma: m?.[1] ?? '', parts: [p.text] });
    else out.at(-1)!.parts.push(p.text);
  }
  return out.map((c) => ({ comma: c.comma, text: c.parts.join('\n\n') }));
}

/** Testo in pezzi di al massimo `max` caratteri, a confine di paragrafo (poi di frase). */
export function pages(text: string, max: number): string[] {
  const out: string[] = [];
  let cur = '';
  const push = (part: string, glue: string) => {
    if (cur && cur.length + glue.length + part.length > max) {
      out.push(cur);
      cur = '';
    }
    cur = cur ? cur + glue + part : part;
  };
  for (const p of paragraphs(text)) {
    if (p.text.length <= max) {
      push(p.text, '\n\n');
      continue;
    }
    if (cur) out.push(cur);
    cur = '';
    for (const s of p.text.split(/(?<=[.;:])\s+/)) {
      for (let i = 0; i < s.length; i += max) push(s.slice(i, i + max), ' ');
    }
    out.push(cur);
    cur = '';
  }
  if (cur) out.push(cur);
  return out;
}
