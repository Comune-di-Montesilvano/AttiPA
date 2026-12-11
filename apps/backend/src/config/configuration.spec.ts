import { afterEach, describe, expect, it, vi } from 'vitest';
import { samplingParams, thinkingMode } from './configuration.js';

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

describe('LLM_SAMPLING_THINKING / LLM_SAMPLING_INSTRUCT', () => {
  it('JSON con i soli parametri ammessi, numeri; vuota = nessuno', () => {
    expect(samplingParams('LLM_SAMPLING_THINKING', '{"temperature":1,"top_p":0.95,"top_k":20,"min_p":0,"presence_penalty":0,"repetition_penalty":1}')).toEqual({
      temperature: 1, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 0, repetition_penalty: 1,
    });
    expect(samplingParams('LLM_SAMPLING_THINKING', '')).toBeUndefined();
    expect(samplingParams('LLM_SAMPLING_THINKING', undefined)).toBeUndefined();
  });

  it('errori chiari: JSON non valido, chiave sconosciuta, valore non numerico', () => {
    expect(() => samplingParams('LLM_SAMPLING_THINKING', '{temperature:1}')).toThrow('LLM_SAMPLING_THINKING: JSON non valido');
    expect(() => samplingParams('LLM_SAMPLING_INSTRUCT', '{"seed":1}')).toThrow('LLM_SAMPLING_INSTRUCT: parametro non ammesso «seed»');
    expect(() => samplingParams('LLM_SAMPLING_INSTRUCT', '{"top_k":"20"}')).toThrow('LLM_SAMPLING_INSTRUCT: «top_k» deve essere un numero');
    expect(() => samplingParams('LLM_SAMPLING_INSTRUCT', '[1]')).toThrow('LLM_SAMPLING_INSTRUCT: atteso un oggetto JSON');
  });
});
