/**
 * Argomenti scritti dai modelli → valori del modulo norme: numero di articolo, data,
 * documento indicato a parole («d.lgs. 36/2023», «regolamento incentivi»).
 */

const SUFFIXES = 'bis|ter|quater|quinquies|sexies|septies|octies|novies|[a-z]*ies';
const ARTICLE_RE = new RegExp(`^(\\d+)\\s*-?\\s*(${SUFFIXES})?((?:\\.\\d+)*)$`);
const STOPWORDS = new Set(
  ('del dei della delle dello degli dell agli all alle allo dal dai dalla dalle dagli nel nei nella nelle nell sul sui sulla '
    + 'sulle sugli sull per con tra fra gli una uno che testo sensi comunale comunali ente').split(' '),
);

/** «art. 12 bis», «12bis», «Articolo 12-Bis» → «12-bis»; «Articolo unico» → «unico»; altro → null. */
export function normalizeArticle(input: string): string | null {
  const s = input.trim().toLowerCase().replace(/^(articolo|art\.?)\s*/, '').trim();
  if (s === 'unico') return 'unico';
  const m = ARTICLE_RE.exec(s);
  if (!m) return null;
  return m[1]! + (m[2] ? `-${m[2]}` : '') + m[3]!;
}

function isoIfValid(y: number, m: number, d: number): string | null {
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : null;
}

/** «2025-03-01», «01/03/2025», «1.3.2025» → «2025-03-01»; date inesistenti o testo → null. */
export function parseToolDate(input: string): string | null {
  const s = input.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return isoIfValid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  return m ? isoIfValid(Number(m[3]), Number(m[2]), Number(m[1])) : null;
}

const tokens = (s: string): string[] =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * Documenti che corrispondono a una descrizione, ordinati per punteggio. I numeri della domanda
 * (numero e anno dell'atto) devono esserci tutti: negli estremi valgono più che nel titolo, così un
 * regolamento che cita «legge 241/1990» non prende il posto della legge. Poi conta ogni parola
 * della domanda trovata (anche al plurale o abbreviata); senza numeri basta una parola, e a pari
 * punteggio decide chi chiama (ambiguità).
 */
export function matchDocuments<T extends { id: string; title: string; reference: string }>(
  query: string,
  docs: T[],
): { id: string; score: number }[] {
  const q = tokens(query);
  const numbers = q.filter((t) => /^\d+$/.test(t)).map(Number);
  const words = q.filter((t) => !/^\d+$/.test(t) && t.length >= 3 && !STOPWORDS.has(t));
  const out: { id: string; score: number }[] = [];
  for (const d of docs) {
    const dt = tokens(`${d.reference} ${d.title}`);
    const nums = (ts: string[]) => new Set(ts.filter((t) => /^\d+$/.test(t)).map(Number));
    const inRef = nums(tokens(d.reference));
    const inAll = nums(dt);
    const level = numbers.every((n) => inRef.has(n)) ? 2 : numbers.every((n) => inAll.has(n)) ? 1 : 0;
    if (numbers.length > 0 && level === 0) continue;
    const dw = dt.filter((t) => !/^\d+$/.test(t));
    const hits = words.filter((w) => {
      const stem = w.slice(0, Math.max(3, w.length - 2));
      return dw.some((t) => t.startsWith(stem));
    }).length;
    const score = (numbers.length > 0 ? level * 100 : 0) + hits;
    if (score > 0) out.push({ id: d.id, score });
  }
  return out.sort((a, b) => b.score - a.score);
}
