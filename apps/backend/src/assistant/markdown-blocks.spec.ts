import { describe, expect, it } from 'vitest';
import { BlockEditError, applyBlocks, joinBlocks, splitBlocks } from './markdown-blocks.js';

describe('splitBlocks', () => {
  it('blocchi separati da una o più righe vuote, senza blocchi vuoti', () => {
    expect(splitBlocks('# Titolo\n\nPrimo\nsegue\n\n\n  \nSecondo\n')).toEqual(['# Titolo', 'Primo\nsegue', 'Secondo']);
    expect(splitBlocks('')).toEqual([]);
    expect(splitBlocks('\n\n')).toEqual([]);
    expect(splitBlocks('a\r\n\r\nb')).toEqual(['a', 'b']);
  });

  it('joinBlocks rimette una riga vuota tra i blocchi', () => {
    expect(joinBlocks(['a', 'b'])).toBe('a\n\nb');
  });
});

describe('applyBlocks', () => {
  const doc = ['A', 'B', 'C'];

  it('sostituisci, inserisci_dopo (anche 0 = in testa), elimina', () => {
    expect(applyBlocks(doc, { op: 'sostituisci', n: 2, testo: 'X' })).toEqual(['A', 'X', 'C']);
    expect(applyBlocks(doc, { op: 'inserisci_dopo', n: 0, testo: 'Z' })).toEqual(['Z', 'A', 'B', 'C']);
    expect(applyBlocks(doc, { op: 'inserisci_dopo', n: 3, testo: 'D' })).toEqual(['A', 'B', 'C', 'D']);
    expect(applyBlocks(doc, { op: 'elimina', n: 1 })).toEqual(['B', 'C']);
    expect(applyBlocks([], { op: 'inserisci_dopo', n: 0, testo: 'primo' })).toEqual(['primo']);
    expect(doc).toEqual(['A', 'B', 'C']);
  });

  it('testo con righe vuote: diventa più blocchi', () => {
    expect(applyBlocks(doc, { op: 'sostituisci', n: 1, testo: 'A1\n\nA2' })).toEqual(['A1', 'A2', 'B', 'C']);
  });

  it('numero inesistente → errore con il totale', () => {
    expect(() => applyBlocks(doc, { op: 'sostituisci', n: 9, testo: 'x' })).toThrow(new BlockEditError('paragrafo 9 inesistente: il documento ne ha 3'));
    expect(() => applyBlocks(doc, { op: 'elimina', n: 0 })).toThrow(BlockEditError);
    expect(() => applyBlocks(doc, { op: 'inserisci_dopo', n: 4, testo: 'x' })).toThrow(BlockEditError);
    expect(() => applyBlocks(doc, { op: 'sostituisci', n: 1, testo: '  ' })).toThrow(new BlockEditError('testo vuoto: per togliere il paragrafo usa elimina'));
  });

  it('sequenza: ogni numero riferito allo stato dopo la modifica precedente', () => {
    const out = [
      { op: 'inserisci_dopo', n: 0, testo: 'IL DIRIGENTE' },
      { op: 'sostituisci', n: 2, testo: 'B2' },
    ].reduce((b, e) => applyBlocks(b, e as Parameters<typeof applyBlocks>[1]), ['A', 'B']);
    expect(out).toEqual(['IL DIRIGENTE', 'B2', 'B']);
  });
});
