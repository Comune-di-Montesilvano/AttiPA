/** Espressione full-text: identica a quella dell'indice IDX_document_chunks_fts (migrazione Norme). */
export const FTS_EXPR = `to_tsvector('italian', coalesce(c.heading, '') || ' ' || c.text)`;

/** Candidati per ciascuna ricerca prima della fusione. */
export const CANDIDATES = 50;

/**
 * Reciprocal Rank Fusion: somma di 1 / (k + rango) su ogni lista in cui l'id compare.
 * Non serve normalizzare punteggi diversi (ts_rank, coseno).
 */
export function rrf(lists: string[][], k = 60): { id: string; score: number }[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + i + 1)));
  }
  return [...scores.entries()].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
}
