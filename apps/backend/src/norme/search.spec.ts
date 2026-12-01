import { describe, expect, it } from 'vitest';
import { ORIGIN_WEIGHT, reweigh, rrf } from './search.js';

describe('rrf', () => {
  it('in testa a entrambe le liste vince; presenza in due liste batte una sola a pari rango', () => {
    const out = rrf([
      ['a', 'b', 'c'],
      ['a', 'c', 'd'],
    ]);
    expect(out.map((r) => r.id)).toEqual(['a', 'c', 'b', 'd']);
    expect(out[0]!.score).toBeCloseTo(2 / 61);
  });

  it('liste vuote', () => {
    expect(rrf([[], []])).toEqual([]);
  });
});

describe('reweigh', () => {
  it("peso dell'origine: a parità di posizione vince la legge del catalogo", () => {
    const ranked = rrf([['scaricata', 'catalogo']]).map((r) => ({ ...r, score: 1 / 61 }));
    const out = reweigh(ranked, (id) => (id === 'scaricata' ? ORIGIN_WEIGHT.assistente : 1));
    expect(out.map((r) => r.id)).toEqual(['catalogo', 'scaricata']);
    expect(out[1]!.score).toBeCloseTo((1 / 61) * 0.8);
  });
  it('pesi uguali: ordine invariato', () => {
    const ranked = rrf([['a', 'b', 'c']]);
    expect(reweigh(ranked, () => 1)).toEqual(ranked);
  });
});
