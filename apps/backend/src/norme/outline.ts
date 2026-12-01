import { ANNEX_HEADING_RE } from './chunks.js';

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
    const own = level < 4 ? ANNEX_HEADING_RE.exec(title) : null;
    const parent = level === 4 ? (section ?? part) : level === 3 ? part : null;
    const node: OutlineNode = { level, title, annex: own ? (own[1] ?? '') : (parent?.annex ?? null), children: [] };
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

/** Righe fino a `max` caratteri; quelle che non entrano diventano «… e altri N». */
function fit(lines: string[], max: number): string {
  const out: string[] = [];
  let size = 0;
  for (let i = 0; i < lines.length; i++) {
    const tail = `… e altri ${lines.length - i}`;
    const room = i === lines.length - 1 ? max : max - tail.length - 1;
    if (size + lines[i]!.length + 1 > room) {
      out.push(tail);
      break;
    }
    out.push(lines[i]!);
    size += lines[i]!.length + 1;
  }
  return out.join('\n');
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
  if (!section) return fit(nodes.map(label), max);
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
