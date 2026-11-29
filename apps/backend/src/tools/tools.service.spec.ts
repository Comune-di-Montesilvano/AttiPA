import { describe, expect, it, vi } from 'vitest';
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
  return { svc: new ToolsService(tinn as unknown as TinnToolsService, norme as unknown as NormeToolsService), tinn, norme };
}

describe('ToolsService', () => {
  it('strumenti Tinn e norme insieme', async () => {
    const ts = await setup().svc.toolset();
    expect(ts.tinnAvailable).toBe(true);
    expect(ts.tools.map((t) => t.name)).toEqual(['tinn_info', 'norme_cerca', 'norme_articolo']);
  });

  it('tinn-gateway giù: restano gli strumenti norme', async () => {
    const ts = await setup(false).svc.toolset();
    expect(ts.tinnAvailable).toBe(false);
    expect(ts.tools.map((t) => t.name)).toEqual(['norme_cerca', 'norme_articolo']);
  });

  it('instradamento per prefisso; nome sconosciuto → errore per il modello', async () => {
    const { svc, tinn, norme } = setup();
    const ts = await svc.toolset();
    expect((await svc.run(ts, 'norme_cerca', { domanda: 'x' })).text).toBe('{"norme":1}');
    expect(norme.run).toHaveBeenCalledWith('norme_cerca', { domanda: 'x' });
    expect((await svc.run(ts, 'tinn_info', {})).text).toBe('{"tinn":1}');
    expect(tinn.run).toHaveBeenCalledWith(ts.tinn, 'tinn_info', {});
    const bad = await svc.run(ts, 'altro', {});
    expect(JSON.parse(bad.text)).toEqual({ error: 'strumento inesistente: altro' });
    expect(bad.step.error).toBe('strumento inesistente: altro');
  });
});
