import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { ChapterNotesService } from '../fonti/chapter-notes.service.js';
import type { TinnService } from '../tinn/tinn.service.js';
import { QUERY_LIMIT, TinnToolsService } from './tinn-tools.service.js';

const views = { dialect: 'SQLite', views: [{ name: 'CAPITOLI', description: 'Capitoli.', columns: ['CAP'] }] };

function setup(viewsUp = true) {
  const tinn = {
    listQueries: vi.fn().mockResolvedValue([]),
    listViews: viewsUp ? vi.fn().mockResolvedValue(views) : vi.fn().mockRejectedValue(new Error('404')),
    runSql: vi.fn().mockResolvedValue({ columns: ['CAP'], rows: [['1/0']], truncated: false }),
  };
  return { svc: new TinnToolsService(tinn as unknown as TinnService), tinn };
}

describe('TinnToolsService: tinn_sql', () => {
  it('viste assenti nel gateway: restano le query, senza tinn_sql', async () => {
    const ts = await setup(false).svc.toolset();
    expect(ts.available).toBe(true);
    expect(ts.tools.map((t) => t.name)).toEqual(['tinn_info']);
  });

  it('esegue il SQL del modello sulle viste con il limite di righe', async () => {
    const { svc, tinn } = setup();
    const ts = await svc.toolset();
    const out = await svc.run(ts, 'tinn_sql', { sql: 'SELECT CAP FROM CAPITOLI' });
    expect(tinn.runSql).toHaveBeenCalledWith('SELECT CAP FROM CAPITOLI', QUERY_LIMIT);
    expect(JSON.parse(out.text).rows).toEqual([['1/0']]);
    expect(out.step).toMatchObject({ tool: 'tinn_sql', rows: 1, truncated: false });
  });

  it('SQL mancante o rifiutato dal gateway: errore per il modello', async () => {
    const { svc, tinn } = setup();
    const ts = await svc.toolset();
    expect(JSON.parse((await svc.run(ts, 'tinn_sql', {})).text)).toEqual({ error: 'parametro mancante: sql' });
    tinn.runSql.mockRejectedValueOnce(new BadRequestException('solo SELECT sulle viste'));
    expect(JSON.parse((await svc.run(ts, 'tinn_sql', { sql: 'DELETE FROM CAPITOLI' })).text)).toEqual({ error: 'solo SELECT sulle viste' });
  });
});

describe('TinnToolsService: note dell\'ente', () => {
  it('aggiunge le note dei capitoli citati; errore delle note: risultato senza note', async () => {
    const tinn = {
      listQueries: vi.fn().mockResolvedValue([{ name: 'disponibilita_capitolo', description: '', params: [{ name: 'CAPITOLO', type: 'number' }] }]),
      listViews: vi.fn().mockRejectedValue(new Error('404')),
      runQuery: vi.fn().mockResolvedValue({ columns: ['CAP', 'DESCRIZIONE'], rows: [['10658/0', 'LICENZE - CAP. E 30901']], truncated: false }),
    };
    const nota = { id: 'n', tipo: 'E', capitolo: 30901, articolo: null, testo: 'Accantonato.', validFrom: '2026-01-01', validTo: null, createdBy: 'a', updatedBy: null };
    const notes = { forRefs: vi.fn().mockResolvedValue([nota]) };
    const svc = new TinnToolsService(tinn as unknown as TinnService, notes as unknown as ChapterNotesService);
    const ts = await svc.toolset();
    const out = await svc.run(ts, 'tinn_disponibilita_capitolo', { CAPITOLO: 10658 });
    expect(notes.forRefs).toHaveBeenCalledWith(
      [{ tipo: 'S', capitolo: 10658, articolo: 0 }, { tipo: 'E', capitolo: 30901, articolo: null }],
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    );
    expect(JSON.parse(out.text).note_ente).toEqual([{ capitolo: 'E 30901', dal: '2026-01-01', nota: 'Accantonato.' }]);
    notes.forRefs.mockRejectedValueOnce(new Error('db giù'));
    expect(JSON.parse((await svc.run(ts, 'tinn_disponibilita_capitolo', { CAPITOLO: 10658 })).text).note_ente).toBeUndefined();
  });
});
