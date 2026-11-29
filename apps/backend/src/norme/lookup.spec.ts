import { describe, expect, it } from 'vitest';
import { matchDocuments, normalizeArticle, parseToolDate } from './lookup.js';

describe('normalizeArticle', () => {
  it('forme scritte dai modelli', () => {
    for (const s of ['12-bis', 'art. 12 bis', '12bis', 'Articolo 12-Bis', 'Art.12 bis', ' 12 - bis ']) expect(normalizeArticle(s), s).toBe('12-bis');
    expect(normalizeArticle('3')).toBe('3');
    expect(normalizeArticle('art. 1-undecies')).toBe('1-undecies');
    expect(normalizeArticle('Articolo unico')).toBe('unico');
    expect(normalizeArticle('2-ter.1')).toBe('2-ter.1');
  });

  it('non articoli', () => {
    for (const s of ['', 'primo', 'art.', 'abc 12']) expect(normalizeArticle(s), s).toBeNull();
  });
});

describe('parseToolDate', () => {
  it('ISO e formato italiano', () => {
    expect(parseToolDate('2025-03-01')).toBe('2025-03-01');
    expect(parseToolDate('01/03/2025')).toBe('2025-03-01');
    expect(parseToolDate('1/3/2025')).toBe('2025-03-01');
    expect(parseToolDate(' 01.03.2025 ')).toBe('2025-03-01');
  });

  it('date inesistenti o testo', () => {
    for (const s of ['ieri', '31/02/2025', '2025-13-01', '']) expect(parseToolDate(s), s).toBeNull();
  });
});

describe('matchDocuments', () => {
  const docs = [
    { id: 'a', title: 'Codice dei contratti pubblici in attuazione della legge 78/2022', reference: 'D.Lgs. 31/03/2023, n. 36' },
    { id: 'b', title: 'Nuove norme in materia di procedimento amministrativo', reference: 'L. 07/08/1990, n. 241' },
    { id: 'c', title: 'Regolamento incentivi funzioni tecniche', reference: 'DGC n. 291 del 07/11/2025' },
    { id: 'd', title: 'Regolamento di contabilità', reference: 'DCC n. 10 del 01/02/2024' },
  ];

  it('estremi con numero e anno', () => {
    expect(matchDocuments('d.lgs. 36/2023', docs)[0]!.id).toBe('a');
    expect(matchDocuments('legge 241/1990', docs)[0]!.id).toBe('b');
    expect(matchDocuments('DGC 291/2025', docs)[0]!.id).toBe('c');
    expect(matchDocuments('d.lgs. 36/2023', docs).map((m) => m.id)).not.toContain('b');
  });

  it('parole del titolo', () => {
    expect(matchDocuments('codice contratti', docs)[0]!.id).toBe('a');
    expect(matchDocuments('regolamento incentivi', docs)[0]!.id).toBe('c');
  });

  it('ambiguo: pari punteggio; nulla in comune: vuoto', () => {
    const r = matchDocuments('regolamento', docs);
    expect(r.slice(0, 2).map((m) => m.id).sort()).toEqual(['c', 'd']);
    expect(r[0]!.score).toBe(r[1]!.score);
    expect(matchDocuments('tributi locali', docs)).toEqual([]);
    // Senza numeri servono tutte le parole: «ricerca» non c'è in nessun titolo.
    expect(matchDocuments('regolamento ricerca', docs)).toEqual([]);
  });
});
