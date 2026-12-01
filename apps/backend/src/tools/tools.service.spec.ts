import { DEFAULT_CONTEXT_PROFILE } from '@attipa/shared-types';
import { describe, expect, it, vi } from 'vitest';
import type { FontiToolsService } from '../fonti/fonti-tools.service.js';
import type { NormeToolsService } from '../norme/norme-tools.service.js';
import type { TinnToolsService } from './tinn-tools.service.js';
import { ToolsService } from './tools.service.js';

const tinnTool = { name: 'tinn_info', description: 'Backup', parameters: { type: 'object' as const, properties: {}, required: [] } };

function setup(tinnUp = true) {
  const tinn = {
    toolset: vi.fn().mockResolvedValue(tinnUp ? { available: true, tools: [tinnTool], queries: [] } : { available: false, tools: [], queries: [] }),
    run: vi.fn().mockResolvedValue({ text: '{"tinn":1}', step: { tool: 'tinn_info', params: {} } }),
  };
  const norme = { run: vi.fn().mockResolvedValue({ text: '{"norme":1}', step: { tool: 'norme_cerca', params: {} } }) };
  const fonti = { run: vi.fn().mockResolvedValue({ text: '{"fonti":1}', step: { tool: 'fonti_vigenti', params: {} } }) };
  return {
    svc: new ToolsService(tinn as unknown as TinnToolsService, norme as unknown as NormeToolsService, fonti as unknown as FontiToolsService),
    tinn,
    norme,
    fonti,
  };
}

describe('ToolsService', () => {
  it('strumenti Tinn e norme insieme', async () => {
    const ts = await setup().svc.toolset();
    expect(ts.tinnAvailable).toBe(true);
    expect(ts.tools.map((t) => t.name)).toEqual(['tinn_info', 'norme_cerca', 'norme_articolo', 'norme_indice', 'norme_elenco', 'normattiva_scarica', 'fonti_vigenti']);
  });

  it('tinn-gateway giù: restano gli strumenti norme', async () => {
    const ts = await setup(false).svc.toolset();
    expect(ts.tinnAvailable).toBe(false);
    expect(ts.tools.map((t) => t.name)).toEqual(['norme_cerca', 'norme_articolo', 'norme_indice', 'norme_elenco', 'normattiva_scarica', 'fonti_vigenti']);
  });

  it('instradamento per prefisso; nome sconosciuto → errore per il modello', async () => {
    const { svc, tinn, norme, fonti } = setup();
    const ts = await svc.toolset();
    expect((await svc.run(ts, 'norme_cerca', { domanda: 'x' })).text).toBe('{"norme":1}');
    expect(norme.run).toHaveBeenCalledWith('norme_cerca', { domanda: 'x' }, DEFAULT_CONTEXT_PROFILE);
    await svc.run(ts, 'normattiva_scarica', { estremi: 'l. 241/1990' });
    expect(norme.run).toHaveBeenCalledWith('normattiva_scarica', { estremi: 'l. 241/1990' }, DEFAULT_CONTEXT_PROFILE);
    expect((await svc.run(ts, 'tinn_info', {})).text).toBe('{"tinn":1}');
    expect(tinn.run).toHaveBeenCalledWith(ts.tinn, 'tinn_info', {});
    expect((await svc.run(ts, 'fonti_vigenti', { area: 'bilancio' })).text).toBe('{"fonti":1}');
    expect(fonti.run).toHaveBeenCalledWith('fonti_vigenti', { area: 'bilancio' });
    const bad = await svc.run(ts, 'altro', {});
    expect(JSON.parse(bad.text)).toEqual({ error: 'strumento inesistente: altro' });
    expect(bad.step.error).toBe('strumento inesistente: altro');
  });
});
