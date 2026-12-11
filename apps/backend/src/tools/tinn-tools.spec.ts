import { describe, expect, it } from 'vitest';
import type { TinnQueryDef, TinnViews } from '../tinn/tinn.service.js';
import type { NotaCapitolo } from '@attipa/shared-types';
import { MAX_CHARS_TO_MODEL, MAX_ROWS_TO_MODEL, chapterRefs, coerceParams, queryForToolName, resultForModel, tinnTools, toolNameForQuery } from './tinn-tools.js';

const storia: TinnQueryDef = {
  name: 'storia_capitolo',
  description: 'Storia di un capitolo',
  params: [
    { name: 'CAPITOLO', type: 'number' },
    { name: 'ARTICOLO', type: 'number' },
    { name: 'DAL', type: 'number' },
  ],
};
const views: TinnViews = {
  dialect: 'SQLite: LIMIT n.',
  views: [
    { name: 'CAPITOLI', description: 'Capitoli di bilancio.\nDISPONIBILE = ASSESTATO - IMPEGNATO.', columns: ['CAP', 'DISPONIBILE'] },
    { name: 'IMPEGNI', description: 'Impegni.', columns: ['NUMERO', 'VALIDO'] },
  ],
};
const fornitore: TinnQueryDef = { name: 'impegni_fornitore', description: '', params: [{ name: 'FORNITORE', type: 'string' }] };

describe('strumenti Tinn', () => {
  it('tinn_info + uno strumento per query, parametri tutti obbligatori', () => {
    const tools = tinnTools([storia, fornitore]);
    expect(tools.map((t) => t.name)).toEqual(['tinn_info', 'tinn_storia_capitolo', 'tinn_impegni_fornitore']);
    expect(tools[1]!.parameters).toEqual({
      type: 'object',
      properties: { CAPITOLO: { type: 'number' }, ARTICOLO: { type: 'number' }, DAL: { type: 'number' } },
      required: ['CAPITOLO', 'ARTICOLO', 'DAL'],
    });
    expect(tools[2]!.description).toBe('impegni_fornitore');
  });

  it('tinn_sql in coda, con dialetto, viste e colonne nella descrizione; solo se le viste ci sono', () => {
    const tools = tinnTools([storia], views);
    expect(tools.map((t) => t.name)).toEqual(['tinn_info', 'tinn_storia_capitolo', 'tinn_sql']);
    const sql = tools[2]!;
    expect(sql.parameters).toEqual({ type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] });
    expect(sql.description).toContain('SQLite: LIMIT n.');
    expect(sql.description).toContain('CAPITOLI: Capitoli di bilancio. DISPONIBILE = ASSESTATO - IMPEGNATO.\n  Colonne: CAP, DISPONIBILE');
    expect(sql.description).toContain('IMPEGNI: Impegni.\n  Colonne: NUMERO, VALIDO');
    expect(tinnTools([storia]).map((t) => t.name)).not.toContain('tinn_sql');
  });

  it('nome strumento ↔ query', () => {
    expect(queryForToolName(toolNameForQuery('storia_capitolo'))).toBe('storia_capitolo');
    expect(queryForToolName('tinn_info')).toBeNull();
    expect(queryForToolName('tinn_sql')).toBeNull();
    expect(queryForToolName('altro')).toBeNull();
  });

  it('coerceParams: numeri anche da stringa (virgola decimale), testi come stringa', () => {
    expect(coerceParams(storia, { CAPITOLO: '10565', ARTICOLO: 0, DAL: '2022' })).toEqual({ CAPITOLO: 10565, ARTICOLO: 0, DAL: 2022 });
    expect(coerceParams({ name: 'q', description: '', params: [{ name: 'MINIMO', type: 'number' }] }, { MINIMO: '1,5' })).toEqual({ MINIMO: 1.5 });
    expect(coerceParams(fornitore, { FORNITORE: '%ROSSI%' })).toEqual({ FORNITORE: '%ROSSI%' });
  });

  it('coerceParams: mancanti o di tipo sbagliato → errore leggibile per il modello', () => {
    expect(() => coerceParams(storia, { CAPITOLO: 1, ARTICOLO: 0 })).toThrow('parametro mancante: DAL');
    expect(() => coerceParams(storia, { CAPITOLO: 'dieci', ARTICOLO: 0, DAL: 2022 })).toThrow('CAPITOLO: numero atteso');
    expect(() => coerceParams(fornitore, { FORNITORE: { a: 1 } })).toThrow('testo atteso');
  });

  it('resultForModel: righe limitate, nota sul taglio, entro il limite di caratteri', () => {
    const small = JSON.parse(resultForModel({ columns: ['A'], rows: [[1], [2]], truncated: false }));
    expect(small).toEqual({ columns: ['A'], rows: [[1], [2]], shown: 2 });

    const many = JSON.parse(resultForModel({ columns: ['A'], rows: Array.from({ length: 300 }, (_, i) => [i]), truncated: true }));
    expect(many.shown).toBe(MAX_ROWS_TO_MODEL);
    expect(many.note).toContain('mostrate 200 righe di 300+');
    expect([MAX_ROWS_TO_MODEL, MAX_CHARS_TO_MODEL]).toEqual([200, 30_000]);

    const wide = resultForModel({ columns: ['T'], rows: Array.from({ length: 100 }, () => ['x'.repeat(1000)]), truncated: false });
    expect(wide.length).toBeLessThanOrEqual(MAX_CHARS_TO_MODEL);
    expect(JSON.parse(wide).note).toContain('Risultato parziale');
  });

  it('ricerca con TROVATI oltre le righe: avviso in testa, prima delle righe', () => {
    const rows = Array.from({ length: 30 }, (_, i) => [`${i}/0`, 51]);
    const text = resultForModel({ columns: ['CAP', 'TROVATI'], rows, truncated: false });
    expect(Object.keys(JSON.parse(text))[0]).toBe('note');
    expect(JSON.parse(text).note).toBe(
      "Ricerca tagliata: trovati 51, mostrati 30 (i primi per disponibile). Il capitolo pertinente può essere tra gli esclusi: restringi con le radici specifiche dell'oggetto prima di concludere.",
    );
    const all = resultForModel({ columns: ['CAP', 'TROVATI'], rows: rows.slice(0, 5).map(([c]) => [c, 5]), truncated: false });
    expect(JSON.parse(all).note).toBeUndefined();
  });

  it('ricerca tagliata e righe troppo lunghe: restano entrambi gli avvisi', () => {
    const rows = Array.from({ length: 30 }, (_, i) => [`${i}/0 ${'x'.repeat(1000)}`, 51]);
    const note = JSON.parse(resultForModel({ columns: ['CAP', 'TROVATI'], rows, truncated: false })).note as string;
    expect(note).toMatch(/^Ricerca tagliata: trovati 51, mostrati 30 .* Risultato parziale: mostrate \d+ righe di 30\./);
  });
});

describe('note dell\'ente sui capitoli', () => {
  const nota: NotaCapitolo = {
    id: 'n1', tipo: 'E', capitolo: 30901, articolo: null, testo: 'Accantonato, mai girato: incassato 0 normale.',
    validFrom: '2026-01-01', validTo: null, createdBy: 'admin', updatedBy: null,
  };

  it('capitoli citati: CAP, CAPITOLO/ARTICOLO, parametri, «CAP. E nnnnn» nella descrizione', () => {
    const r = { columns: ['CAP', 'DESCRIZIONE'], rows: [['10658/0', 'LICENZE SOFTWARE C.U.C. - CAP. E 30901']], truncated: false };
    expect(chapterRefs('tinn_cerca_capitoli', {}, r)).toEqual([
      { tipo: 'S', capitolo: 10658, articolo: 0 },
      { tipo: 'E', capitolo: 30901, articolo: null },
    ]);
    const none = { columns: ['A'], rows: [], truncated: false };
    expect(chapterRefs('tinn_disponibilita_capitolo', { CAPITOLO: 10658, ARTICOLO: 3 }, none)).toEqual([{ tipo: 'S', capitolo: 10658, articolo: 3 }]);
    expect(chapterRefs('tinn_accertamenti_capitolo', { CAPITOLO: 30901, ARTICOLO: 0 }, none)).toEqual([{ tipo: 'E', capitolo: 30901, articolo: 0 }]);
    const sql = { columns: ['TIPO', 'CAPITOLO', 'ARTICOLO'], rows: [['E', 30901, 0], ['S', 10658, 0]], truncated: false };
    expect(chapterRefs('tinn_sql', { sql: 'SELECT … FROM CAPITOLI' }, sql)).toEqual([
      { tipo: 'E', capitolo: 30901, articolo: 0 },
      { tipo: 'S', capitolo: 10658, articolo: 0 },
    ]);
    const acc = { columns: ['CAP'], rows: [['30901/0']], truncated: false };
    expect(chapterRefs('tinn_sql', { sql: 'select cap from accertamenti' }, acc)).toEqual([{ tipo: 'E', capitolo: 30901, articolo: 0 }]);
  });

  it('note in testa al risultato, anche accorciato; nessuna nota: risultato invariato', () => {
    const rows = Array.from({ length: 300 }, (_, i) => [`${i}/0`, 'x'.repeat(500)]);
    const text = resultForModel({ columns: ['CAP', 'T'], rows, truncated: false }, [nota]);
    const out = JSON.parse(text);
    expect(Object.keys(out)[0]).toBe('note_ente');
    expect(out.note_ente).toEqual([{ capitolo: 'E 30901', dal: '2026-01-01', nota: nota.testo }]);
    expect(text.length).toBeLessThanOrEqual(MAX_CHARS_TO_MODEL);
    const plain = { columns: ['A'], rows: [[1]], truncated: false };
    expect(resultForModel(plain, [])).toBe(resultForModel(plain));
  });
});
