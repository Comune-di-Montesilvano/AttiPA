import { describe, expect, it } from 'vitest';
import { rrf } from './search.js';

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
