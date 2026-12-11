import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAiCompatibleProvider } from './openai-compatible.provider.js';
import { LlmAbortedError, LlmError } from './llm.types.js';

const opts = { baseUrl: 'http://ollama:11434/v1/', model: 'qwen3:8b', apiKey: '', timeoutMs: 1000 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('OpenAiCompatibleProvider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('chat: corpo Chat Completions, strumenti, risposta testuale', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ choices: [{ message: { role: 'assistant', content: 'Ciao' } }] }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await new OpenAiCompatibleProvider(opts).chat({
      messages: [{ role: 'user', content: 'ciao' }],
      tools: [{ name: 't', description: 'd', parameters: { type: 'object', properties: {}, required: [] } }],
    });
    expect(res).toEqual({ content: 'Ciao', toolCalls: [] });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://ollama:11434/v1/chat/completions');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: 'qwen3:8b', stream: true, messages: [{ role: 'user', content: 'ciao' }] });
    expect(body.tools[0]).toEqual({ type: 'function', function: { name: 't', description: 'd', parameters: { type: 'object', properties: {}, required: [] } } });
    expect((init.headers as Record<string, string>)['Authorization']).toBeUndefined();
  });

  it('campionamento: parametri della modalità (ragionamento se non spento), predefinito temperature 0.1', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(json({ choices: [{ message: { role: 'assistant', content: 'ok' } }] })));
    vi.stubGlobal('fetch', fetchMock);
    const thinking = { temperature: 1, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 0 };
    const instruct = { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 1.5 };
    const p = new OpenAiCompatibleProvider({ ...opts, sampling: { thinking, instruct } });
    await p.chat({ messages: [{ role: 'user', content: 'a' }], thinking: true });
    await p.chat({ messages: [{ role: 'user', content: 'a' }], thinking: false });
    await p.chat({ messages: [{ role: 'user', content: 'a' }] });
    await new OpenAiCompatibleProvider(opts).chat({ messages: [{ role: 'user', content: 'a' }], thinking: true });
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse((c as [string, RequestInit])[1].body as string) as Record<string, unknown>);
    expect(bodies[0]).toMatchObject(thinking);
    expect(bodies[1]).toMatchObject(instruct);
    expect(bodies[2]).toMatchObject(thinking);
    expect(bodies[3]).toMatchObject({ temperature: 0.1 });
    expect(bodies[3]).not.toHaveProperty('top_k');
  });

  it('ragionamento: chat_template_kwargs solo se thinking è indicato', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(json({ choices: [{ message: { role: 'assistant', content: 'ok' } }] })));
    vi.stubGlobal('fetch', fetchMock);
    const p = new OpenAiCompatibleProvider(opts);
    await p.chat({ messages: [{ role: 'user', content: 'a' }], thinking: false });
    await p.chat({ messages: [{ role: 'user', content: 'a' }], thinking: true });
    await p.chat({ messages: [{ role: 'user', content: 'a' }] });
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse((c as [string, RequestInit])[1].body as string));
    expect(bodies[0].chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(bodies[1].chat_template_kwargs).toEqual({ enable_thinking: true });
    expect(bodies[2]).not.toHaveProperty('chat_template_kwargs');
  });

  it("tool_choice 'none' solo se indicato, con gli strumenti presenti", async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(json({ choices: [{ message: { role: 'assistant', content: 'ok' } }] })));
    vi.stubGlobal('fetch', fetchMock);
    const p = new OpenAiCompatibleProvider(opts);
    const tools = [{ name: 't', description: 'd', parameters: { type: 'object' as const, properties: {}, required: [] } }];
    await p.chat({ messages: [{ role: 'user', content: 'a' }], tools, toolChoice: 'none' });
    await p.chat({ messages: [{ role: 'user', content: 'a' }], tools });
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse((c as [string, RequestInit])[1].body as string));
    expect(bodies[0]).toMatchObject({ tool_choice: 'none' });
    expect(bodies[0].tools).toHaveLength(1);
    expect(bodies[1]).not.toHaveProperty('tool_choice');
  });

  it('tool call con argomenti stringa JSON (OpenAI) o oggetto (Ollama)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        json({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  { id: 'a', type: 'function', function: { name: 'x', arguments: '{"ANNO":2026}' } },
                  { function: { name: 'y', arguments: { CAPITOLO: '10565' } } },
                ],
              },
            },
          ],
        }),
      ),
    );
    const res = await new OpenAiCompatibleProvider(opts).chat({ messages: [] });
    expect(res).toEqual({
      content: '',
      toolCalls: [
        { id: 'a', name: 'x', arguments: { ANNO: 2026 } },
        { id: 'call_1', name: 'y', arguments: { CAPITOLO: '10565' } },
      ],
    });
  });

  it('messaggi assistant con tool call e messaggi tool nel formato del filo', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ choices: [{ message: { content: 'ok' } }] }));
    vi.stubGlobal('fetch', fetchMock);
    await new OpenAiCompatibleProvider(opts).chat({
      messages: [
        { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'x', arguments: { A: 1 } }] },
        { role: 'tool', toolCallId: 'a', content: '{}' },
      ],
    });
    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.messages).toEqual([
      { role: 'assistant', content: '', tool_calls: [{ id: 'a', type: 'function', function: { name: 'x', arguments: '{"A":1}' } }] },
      { role: 'tool', tool_call_id: 'a', content: '{}' },
    ]);
    expect(body.tools).toBeUndefined();
  });

  it('chiave API come Bearer', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ data: [{ id: 'm1' }, { id: 'm2' }] }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(new OpenAiCompatibleProvider({ ...opts, apiKey: 'sk-x' }).models()).resolves.toEqual(['m1', 'm2']);
    expect(((fetchMock.mock.calls[0] as [string, RequestInit])[1].headers as Record<string, string>)['Authorization']).toBe('Bearer sk-x');
  });

  it('errori: rete, HTTP, timeout, argomenti illeggibili, risposta vuota', async () => {
    const p = new OpenAiCompatibleProvider(opts);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(p.models()).rejects.toThrow(new LlmError('Modello non raggiungibile'));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })));
    await expect(p.models()).rejects.toThrow('Modello non raggiungibile (ECONNREFUSED)');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' })));
    await expect(p.models()).rejects.toThrow('entro 1 s');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('model "x" not found', { status: 404 })));
    await expect(p.chat({ messages: [] })).rejects.toThrow('HTTP 404: model "x" not found');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ choices: [{ message: { tool_calls: [{ function: { name: 'x', arguments: '{rotto' } }] } }] })));
    await expect(p.chat({ messages: [] })).rejects.toThrow('argomenti non validi');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ choices: [] })));
    await expect(p.chat({ messages: [] })).rejects.toThrow('senza messaggio');
  });

  it('streaming SSE: testo e tool call a frammenti ricomposti per index', async () => {
    const events = [
      { choices: [{ delta: { role: 'assistant', content: 'Contro' } }] },
      { choices: [{ delta: { content: 'llo.' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', type: 'function', function: { name: 'tinn_q', arguments: '{"ANNO":' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '2026}' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 1, function: { name: 'tinn_info', arguments: { X: 1 } } }] } }] },
    ];
    const sse = events.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`).join('') + 'data: [DONE]';
    // Spezzato a metà di una riga, come può capitare sulla rete.
    const enc = new TextEncoder().encode(sse);
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.slice(0, 37));
        c.enqueue(enc.slice(37));
        c.close();
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })));
    await expect(new OpenAiCompatibleProvider(opts).chat({ messages: [] })).resolves.toEqual({
      content: 'Controllo.',
      toolCalls: [
        { id: 'a', name: 'tinn_q', arguments: { ANNO: 2026 } },
        { id: 'call_1', name: 'tinn_info', arguments: { X: 1 } },
      ],
    });
  });

  it('streaming SSE: ogni frammento di testo va a onDelta', async () => {
    const events = [{ choices: [{ delta: { content: 'Ciao ' } }] }, { choices: [{ delta: { content: 'mondo' } }] }];
    const sse = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(sse, { headers: { 'Content-Type': 'text/event-stream' } })));
    const deltas: string[] = [];
    const res = await new OpenAiCompatibleProvider(opts).chat({ messages: [], onDelta: (d) => deltas.push(d) });
    expect(res.content).toBe('Ciao mondo');
    expect(deltas).toEqual(['Ciao ', 'mondo']);
  });

  it('streaming SSE interrotto prima della fine (connessione caduta durante il ragionamento) → errore, non risposta vuota', async () => {
    const sse = `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'Penso…' } }] })}\n\n`;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(sse, { headers: { 'Content-Type': 'text/event-stream' } })));
    await expect(new OpenAiCompatibleProvider(opts).chat({ messages: [] })).rejects.toThrow(/interrott/);
  });

  it('streaming SSE con errore del server (vLLM: HTTP 200 e {"error"} nello stream) → LlmError con il messaggio', async () => {
    const error = { message: 'The min_p and logit_bias sampling parameters are not yet supported with speculative decoding.', type: 'BadRequestError', code: 400 };
    const sse = `data: ${JSON.stringify({ error })}\n\ndata: [DONE]\n\n`;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(sse, { headers: { 'Content-Type': 'text/event-stream' } })));
    const p = new OpenAiCompatibleProvider(opts).chat({ messages: [] });
    await expect(p).rejects.toBeInstanceOf(LlmError);
    await expect(p).rejects.toThrow('Il modello ha risposto con un errore (400): The min_p and logit_bias sampling parameters');
  });

  it('streaming SSE: finish_reason senza [DONE] basta come fine', async () => {
    const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: 'Ok' }, finish_reason: 'stop' }] })}\n\n`;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(sse, { headers: { 'Content-Type': 'text/event-stream' } })));
    expect((await new OpenAiCompatibleProvider(opts).chat({ messages: [] })).content).toBe('Ok');
  });

  it('streaming SSE: ragionamento a onReasoning, uso dei token e motivo di fine nel risultato', async () => {
    const events = [
      { choices: [{ delta: { reasoning_content: 'Penso ' } }] },
      { choices: [{ delta: { reasoning: 'ancora' } }] },
      { choices: [{ delta: { content: 'Ok' }, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 100, completion_tokens: 40, completion_tokens_details: { reasoning_tokens: 30 } } },
    ];
    const sse = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n';
    const fetchMock = vi.fn().mockResolvedValue(new Response(sse, { headers: { 'Content-Type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetchMock);
    const reasoning: string[] = [];
    const res = await new OpenAiCompatibleProvider(opts).chat({ messages: [], onReasoning: (t) => reasoning.push(t) });
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    expect(reasoning).toEqual(['Penso ', 'ancora']);
    expect(res).toMatchObject({ content: 'Ok', finishReason: 'stop', usage: { prompt: 100, completion: 40, reasoning: 30 } });
  });

  it('interruzione dal chiamante: LlmAbortedError, distinto da timeout e rete', async () => {
    const ctrl = new AbortController();
    vi.stubGlobal('fetch', vi.fn().mockImplementation((_u: string, init: RequestInit) =>
      new Promise((_r, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))));
    const p = new OpenAiCompatibleProvider({ ...opts, timeoutMs: 60_000 }).chat({ messages: [], signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toBeInstanceOf(LlmAbortedError);
  });

  it('server che rifiuta stream_options: si riprova senza, e non lo si manda più', async () => {
    const ok = () => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Ok' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{"detail":"extra fields not permitted: stream_options"}', { status: 400 }))
      .mockImplementation(async () => ok());
    vi.stubGlobal('fetch', fetchMock);
    const p = new OpenAiCompatibleProvider(opts);
    expect((await p.chat({ messages: [] })).content).toBe('Ok');
    await p.chat({ messages: [] });
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse(c[1].body as string) as Record<string, unknown>);
    expect(bodies.map((b) => 'stream_options' in b)).toEqual([true, false, false]);
  });

  it('streaming SSE: frammento illeggibile → errore', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('data: {rotto\n\n', { headers: { 'Content-Type': 'text/event-stream' } })));
    await expect(new OpenAiCompatibleProvider(opts).chat({ messages: [] })).rejects.toThrow('non leggibile');
  });
});

describe('OpenAiCompatibleProvider.embed', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('POST /embeddings con modello e testi; vettori in ordine di index', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await new OpenAiCompatibleProvider(opts).embed('bge-m3', ['a', 'b']);
    expect(res).toEqual([[1, 0], [0, 1]]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://ollama:11434/v1/embeddings');
    expect(JSON.parse(init.body as string)).toEqual({ model: 'bge-m3', input: ['a', 'b'] });
  });

  it('errore HTTP o numero di vettori sbagliato → LlmError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ error: 'x' }, 500)));
    await expect(new OpenAiCompatibleProvider(opts).embed('m', ['a'])).rejects.toBeInstanceOf(LlmError);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ data: [] })));
    await expect(new OpenAiCompatibleProvider(opts).embed('m', ['a'])).rejects.toBeInstanceOf(LlmError);
  });
});
