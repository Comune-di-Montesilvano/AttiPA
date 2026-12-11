import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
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
