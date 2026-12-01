import { ANNEX_HEADING_RE, annexLabel } from './chunks.js';

/** Struttura di una norma dai titoli del Markdown (`##` parte/allegato, `###` sezione, `####` articolo). */
export interface OutlineNode {
  level: 2 | 3 | 4;
  title: string;
  /** Etichetta dell'allegato a cui appartiene il nodo; null nel corpo. */
  annex: string | null;
  children: OutlineNode[];
}

const HEADING_RE = /^(#{2,4})\s+(.+?)\s*$/;

export function outline(markdown: string): OutlineNode[] {
  const roots: OutlineNode[] = [];
  let part: OutlineNode | null = null;
  let section: OutlineNode | null = null;
  for (const line of markdown.split('\n')) {
    const h = HEADING_RE.exec(line);
    if (!h) continue;
    const level = h[1]!.length as 2 | 3 | 4;
    const title = h[2]!;
    const own = level < 4 ? annexLabel(title) : null;
    const parent = level === 4 ? (section ?? part) : level === 3 ? part : null;
    const node: OutlineNode = { level, title, annex: own ?? parent?.annex ?? null, children: [] };
    (parent ? parent.children : roots).push(node);
    if (level === 2) {
      part = node;
      section = null;
    } else if (level === 3) {
      section = node;
    }
  }
  return roots;
}

const articles = (n: OutlineNode): number => (n.level === 4 ? 1 : n.children.reduce((s, c) => s + articles(c), 0));

function label(n: OutlineNode): string {
  if (n.level === 4) return n.title;
  const count = articles(n);
  return count ? `${n.title} (${count} ${count === 1 ? 'articolo' : 'articoli'})` : n.title;
}

/** Peso di una riga nel JSON per il modello: l'a capo diventa «\n» (2 caratteri). */
const cost = (line: string): number => line.length + 2;

/** Righe fino a `max` caratteri; quelle che non entrano diventano «… e altri N». Una prima riga troppo lunga si accorcia. */
function fit(lines: string[], max: number): string {
  const out: string[] = [];
  let size = 0;
  for (let i = 0; i < lines.length; i++) {
    const tail = `… e altri ${lines.length - i}`;
    const room = i === lines.length - 1 ? max : max - cost(tail);
    if (size + cost(lines[i]!) > room) {
      if (i === 0 && room > 20) {
        out.push(`${lines[0]!.slice(0, room - 3).trimEnd()}…`);
        if (lines.length > 1) out.push(`… e altri ${lines.length - 1}`);
      } else {
        out.push(tail);
      }
      break;
    }
    out.push(lines[i]!);
    size += cost(lines[i]!);
  }
  return out.join('\n');
}

/**
 * Primo livello: parti del corpo e allegati con il numero di articoli. Se gli allegati per esteso non entrano,
 * una riga con le sole etichette, così il modello le conosce tutte (es. 41 allegati del D.Lgs. 36/2023).
 */
function top(nodes: OutlineNode[], max: number): string {
  const full = nodes.map(label);
  if (full.reduce((s, l) => s + cost(l), 0) <= max) return full.join('\n');
  const annexes = nodes.filter((n) => n.annex !== null);
  if (!annexes.length) return fit(full, max);
  const compact = fit(
    [`Allegati (${annexes.length}): ${annexes.map((n) => n.annex || n.title).join(', ')}. Titoli e articoli: «sezione» con l'etichetta.`],
    Math.min(max, Math.max(Math.floor(max / 2), 600)),
  );
  return `${fit(nodes.filter((n) => n.annex === null).map(label), max - cost(compact))}\n${compact}`;
}

function find(nodes: OutlineNode[], section: string): OutlineNode | undefined {
  const all: OutlineNode[] = [];
  const walk = (ns: OutlineNode[]) => ns.forEach((n) => (all.push(n), walk(n.children)));
  walk(nodes);
  const q = section.trim().toLowerCase();
  return (
    all.find((n) => n.level < 4 && n.annex !== null && n.annex.toLowerCase() === q && ANNEX_HEADING_RE.test(n.title)) ??
    all.find((n) => n.level < 4 && n.title.toLowerCase().includes(q))
  );
}

/**
 * Indice per il modello. Senza `section`: primo livello (parti, allegati) con il numero di articoli.
 * Con `section` (etichetta di allegato o parole del titolo): il contenuto di quel nodo fino agli articoli.
 */
export function renderOutline(nodes: OutlineNode[], section: string | undefined, max: number): string {
  if (!section) return top(nodes, max);
  const node = find(nodes, section);
  if (!node) return fit([`Nessuna sezione «${section}». Sezioni: ${nodes.map((n) => n.title).join('; ')}`], max);
  const lines: string[] = [label(node)];
  const walk = (ns: OutlineNode[], depth: number) => {
    for (const n of ns) {
      lines.push(`${'  '.repeat(depth)}${label(n)}`);
      walk(n.children, depth + 1);
    }
  };
  walk(node.children, 1);
  return fit(lines, max);
}
