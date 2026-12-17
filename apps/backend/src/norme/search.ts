/** Espressione full-text: identica a quella dell'indice IDX_document_chunks_fts (migrazione Norme). */
export const FTS_EXPR = `to_tsvector('italian', coalesce(c.heading, '') || ' ' || c.text)`;

/**
 * tsquery con almeno una delle parole del parametro SQL `param` (le `&` di websearch_to_tsquery diventano `|`):
 * ripiego quando nessun passaggio le contiene tutte, come capita alle domande lunghe del modello.
 * Le frasi tra virgolette (`<->`) restano intere; ts_rank premia i passaggi con più parole.
 */
export const anyWordsQuery = (param: string): string => `replace(websearch_to_tsquery('italian', ${param})::text, ' & ', ' | ')::tsquery`;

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

/** Peso per origine della legge (spec §3): le leggi scaricate dall'assistente dopo quelle del catalogo. */
export const ORIGIN_WEIGHT = { assistente: 0.8 } as const;

/** Punteggi moltiplicati per il peso del documento, poi riordinati (stabile a pari punteggio). */
export function reweigh(ranked: { id: string; score: number }[], weightOf: (id: string) => number): { id: string; score: number }[] {
  return ranked
    .map((r, i) => ({ id: r.id, score: r.score * weightOf(r.id), i }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map(({ id, score }) => ({ id, score }));
}
