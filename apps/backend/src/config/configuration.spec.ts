import { afterEach, describe, expect, it, vi } from 'vitest';
import { thinkingMode } from './configuration.js';

describe('LLM_THINKING', () => {
  afterEach(() => vi.restoreAllMocks());

  it('valori validi così come sono; vuoto = auto senza avviso', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(thinkingMode('off')).toBe('off');
    expect(thinkingMode('server')).toBe('server');
    expect(thinkingMode('')).toBe('auto');
    expect(thinkingMode(undefined)).toBe('auto');
    expect(warn).not.toHaveBeenCalled();
  });

  it('valore scritto male: auto con avviso', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(thinkingMode('of')).toBe('auto');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('LLM_THINKING'));
  });
});
