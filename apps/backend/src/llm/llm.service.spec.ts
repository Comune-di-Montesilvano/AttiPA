import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import type { AppConfiguration } from '../config/configuration.js';
import { LlmService } from './llm.service.js';

type Llm = AppConfiguration['llm'];
const base: Llm = { provider: 'openai-compatible', baseUrl: 'http://ollama:11434/v1', model: 'qwen3', apiKey: 'segreta', timeoutMs: 1000, maxSteps: 6, embedModel: '', embedBaseUrl: '', embedApiKey: '', thinking: 'auto', savePrompts: false, sampling: {} };
const service = (llm: Partial<Llm> = {}) => new LlmService({ get: () => ({ ...base, ...llm }) } as unknown as ConfigService<AppConfiguration, true>);
const models = (ids: string[]) => vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: ids.map((id) => ({ id })) })));

describe('LlmService.status', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('raggiungibile, modello senza tag = :latest; nessuna credenziale nella risposta', async () => {
    vi.stubGlobal('fetch', models(['qwen3:latest', 'llama3:8b']));
    const s = await service().status();
    expect(s).toEqual({ provider: 'openai-compatible', model: 'qwen3', endpoint: 'ollama:11434', embedModel: '', reachable: true, modelAvailable: true });
    expect(JSON.stringify(s)).not.toContain('segreta');
  });

  it('modello assente sull\'endpoint', async () => {
    vi.stubGlobal('fetch', models(['llama3:8b']));
    await expect(service({ model: 'qwen3:8b' }).status()).resolves.toMatchObject({ reachable: true, modelAvailable: false, error: expect.stringContaining('non presente') });
  });

  it('endpoint giù', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(service().status()).resolves.toMatchObject({ reachable: false, error: 'Modello non raggiungibile' });
  });

  it('configurazione incompleta: nessuna chiamata, errore chiaro', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(service({ model: '' }).status()).resolves.toMatchObject({ error: 'LLM_MODEL non configurato' });
    await expect(service({ provider: 'altro' }).status()).resolves.toMatchObject({ error: expect.stringContaining("'altro' non supportato") });
    await expect(service({ model: '' }).chat({ messages: [] })).rejects.toThrow('LLM_MODEL non configurato');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('LlmService.embed', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lotti da 32 testi', async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const { input } = JSON.parse(init.body as string) as { input: string[] };
      return new Response(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [index] })) }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const texts = Array.from({ length: 70 }, (_, i) => `t${i}`);
    const res = await service({ embedModel: 'bge-m3' }).embed(texts);
    expect(res).toHaveLength(70);
    expect(fetchMock.mock.calls.map(([, init]) => (JSON.parse((init as RequestInit).body as string) as { input: string[] }).input.length)).toEqual([32, 32, 6]);
  });

  it('LLM_EMBED_BASE_URL: embedding su un endpoint proprio, chiave propria o quella della chat', async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const { input } = JSON.parse(init.body as string) as { input: string[] };
      return new Response(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [index] })) }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const call = () => fetchMock.mock.calls.at(-1) as [string, RequestInit];
    await service({ embedModel: 'bge-m3', embedBaseUrl: 'http://spark:18766/v1/', embedApiKey: 'emb' }).embed(['a']);
    expect(call()[0]).toBe('http://spark:18766/v1/embeddings');
    expect((call()[1].headers as Record<string, string>)['Authorization']).toBe('Bearer emb');
    await service({ embedModel: 'bge-m3', embedBaseUrl: 'http://spark:18766/v1' }).embed(['a']);
    expect((call()[1].headers as Record<string, string>)['Authorization']).toBe('Bearer segreta');
    await service({ embedModel: 'bge-m3' }).embed(['a']);
    expect(call()[0]).toBe('http://ollama:11434/v1/embeddings');
  });

  it('senza LLM_EMBED_MODEL: errore chiaro, nessuna chiamata', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const s = service({ embedModel: '' });
    expect(s.embedModel).toBe('');
    await expect(s.embed(['a'])).rejects.toThrow('LLM_EMBED_MODEL non configurato');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
