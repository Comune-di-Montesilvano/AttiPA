/**
 * Estremi di una legge scritti dal modello («d.lgs. 152/2006», «legge 7 agosto 1990, n. 241», URN) → criteri
 * per normattiva-gateway `/resolve`. Verso Normattiva vanno solo estremi o poche parole del titolo, mai testo
 * della conversazione (spec catalogo-leggi, anti-obiettivi).
 */

export type Estremi = { urn: string } | { tipo: string | null; anno: number; numero: string };
export type ResolveQuery = Estremi | { titolo: string };

/** Tipi riconosciuti, dal più lungo: «regio decreto-legge» prima di «regio decreto», «legge» prima di «l.». */
const TYPES: [string, string][] = [
  ['decreto\\s+legislativo|d\\.?\\s*lgs\\.?', 'decreto.legislativo'],
  ['decreto\\s+del\\s+presidente\\s+della\\s+repubblica|d\\.?\\s*p\\.?\\s*r\\.?', 'decreto.del.presidente.della.repubblica'],
  ['regio\\s+decreto[\\s-]+legge|r\\.?\\s*d\\.?\\s*l\\.?', 'regio.decreto.legge'],
  ['regio\\s+decreto|r\\.?\\s*d\\.?', 'regio.decreto'],
  ['decreto[\\s-]+legge|d\\.?\\s*l\\.?', 'decreto.legge'],
  ['legge\\s+costituzionale|l\\.?\\s*cost\\.?', 'legge.costituzionale'],
  ['legge|l\\.?', 'legge'],
];
const NOT_RESOLVABLE = /^(?:d\.?\s*p\.?\s*c\.?\s*m\.?|decreto\s+del\s+presidente\s+del\s+consiglio)/;
const MINISTERIAL = /^(?:d\.?\s*m\.?|decreto\s+ministeriale|decreto\s+interministeriale)(?:\s|$|\d)/;
const MONTHS = 'gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre';
const RESTS: RegExp[] = [
  // 152/2006, n. 152/2006
  /^(?:n\.?\s*)?(?<numero>\d{1,5})\s*\/\s*(?<anno>\d{4})$/,
  // 3 aprile 2006, n. 152 — del 3 aprile 2006 n. 152
  new RegExp(`^(?:del\\s+)?\\d{1,2}\\s+(?:${MONTHS})\\s+(?<anno>\\d{4}),?\\s*n\\.?\\s*(?<numero>\\d{1,5})$`),
  // n. 152 del 2006
  /^n\.?\s*(?<numero>\d{1,5})\s+del\s+(?<anno>\d{4})$/,
];
const PERMALINK_RE = /^https:\/\/(?:www\.)?normattiva\.it\/uri-res\/N2Ls\?/i;
const URN_RE = /^urn:nir:stato:[a-z.]+:\d{4}-\d{2}-\d{2};\d+[a-z]*$/;
export const MAX_TITLE_WORDS = 6;
export const MAX_TITLE_CHARS = 80;

/** Toglie `!vig=…` da un permalink (indexOf: una regex `!vig=.*$` è quadratica su input ostile). */
export function stripVig(s: string): string {
  const i = s.toLowerCase().indexOf('!vig=');
  return i < 0 ? s : s.slice(0, i);
}

/** Estremi riconosciuti; null se il testo non è un URN né tipo/numero/anno (allora si cerca per titolo). */
export function parseEstremi(input: string): Estremi | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, ' ');
  const urn = stripVig(s.replace(PERMALINK_RE, ''));
  if (URN_RE.test(urn)) return { urn };
  if (NOT_RESOLVABLE.test(s)) throw new Error('i DPCM non si scaricano per estremi: chiedere all\'amministratore di aggiungerlo con l\'URN');
  if (MINISTERIAL.test(s)) throw new Error('i decreti ministeriali non si scaricano per estremi: chiedere all\'amministratore di aggiungerlo con l\'URN');
  let tipo: string | null = null;
  let rest = s;
  for (const [pattern, urnType] of TYPES) {
    const m = new RegExp(`^(?:${pattern})(?:\\s+|(?<=\\.)|(?=\\d))`).exec(s);
    if (m) {
      tipo = urnType;
      rest = s.slice(m[0].length).trim();
      break;
    }
  }
  for (const re of RESTS) {
    const m = re.exec(rest);
    if (m?.groups) {
      const anno = Number(m.groups['anno']);
      if (anno < 1800 || anno > new Date().getFullYear()) return null;
      return { tipo, anno, numero: String(Number(m.groups['numero'])) };
    }
  }
  return null;
}

/** Parole del titolo da mandare a Normattiva: poche, senza cifre né simboli (mai dati di una pratica). */
export function titleWords(input: string): string {
  const s = input.trim().replace(/\s+/g, ' ');
  if (s.length > MAX_TITLE_CHARS) throw new Error(`parole del titolo: al massimo ${MAX_TITLE_CHARS} caratteri`);
  if (/[\d@€$%]/.test(s)) throw new Error('parole del titolo senza cifre né simboli: per un atto preciso usare tipo, numero e anno');
  const words = s.split(' ').filter(Boolean);
  if (!words.length || words.length > MAX_TITLE_WORDS) throw new Error(`parole del titolo: al massimo ${MAX_TITLE_WORDS} parole`);
  return words.join(' ').toLowerCase();
}

/** Chiave del lavoro `risolvi` nella coda: richieste uguali condividono lo stesso lavoro. */
export function estremiKey(q: ResolveQuery): string {
  if ('urn' in q) return q.urn;
  if ('titolo' in q) return `titolo:${q.titolo}`;
  return `${q.tipo ?? '*'}:${q.anno}:${q.numero}`;
}
