import { LlmAbortedError, LlmError, type Sampling, type ChatMessage, type ChatRequest, type ChatResult, type ChatUsage, type LlmProvider, type ToolCall } from './llm.types.js';

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
  /** Campionamento per modalità; assente = temperature 0.1. */
  sampling?: Sampling;
}

interface WireToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string | Record<string, unknown> };
}

interface WireMessage {
  role: string;
  content?: string | null;
  tool_calls?: WireToolCall[];
  tool_call_id?: string;
}

function toWire(m: ChatMessage): WireMessage {
  switch (m.role) {
    case 'assistant':
      return {
        role: 'assistant',
        content: m.content,
        ...(m.toolCalls?.length
          ? {
              tool_calls: m.toolCalls.map((c) => ({
                id: c.id,
                type: 'function',
                function: { name: c.name, arguments: JSON.stringify(c.arguments) },
              })),
            }
          : {}),
      };
    case 'tool':
      return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
    default:
      return { role: m.role, content: m.content };
  }
}

/** Argomenti dello strumento: stringa JSON (OpenAI) o oggetto (alcune versioni di Ollama). */
function parseArguments(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== 'string' || raw.trim() === '') return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw new LlmError('Il modello ha restituito argomenti non validi per uno strumento');
  }
}

interface WireUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  completion_tokens_details?: { reasoning_tokens?: number } | null;
}

interface StreamChunk {
  choices?: {
    delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; tool_calls?: (WireToolCall & { index?: number })[] };
    finish_reason?: string | null;
  }[];
  usage?: WireUsage | null;
  /** vLLM: errore dopo l'apertura dello stream (HTTP 200), es. parametro di campionamento non supportato. */
  error?: { message?: string; code?: number | string } | null;
}

function toUsage(u: WireUsage | null | undefined): ChatUsage | undefined {
  if (!u || typeof u.prompt_tokens !== 'number' || typeof u.completion_tokens !== 'number') return undefined;
  const reasoning = u.completion_tokens_details?.reasoning_tokens;
  return { prompt: u.prompt_tokens, completion: u.completion_tokens, ...(typeof reasoning === 'number' ? { reasoning } : {}) };
}

interface StreamResult {
  message: WireMessage;
  usage?: ChatUsage;
  finishReason?: string;
}

/**
 * Server-Sent Events di Chat Completions: testo e tool call arrivano a pezzi (`delta`); gli
 * argomenti di una tool call sono frammenti di stringa da concatenare, per `index`.
 */
async function readStream(res: Response, onDelta?: (text: string) => void, onReasoning?: (text: string) => void): Promise<StreamResult> {
  let content = '';
  const calls = new Map<number, { id?: string; name: string; args: string; obj?: Record<string, unknown> }>();
  const decoder = new TextDecoder();
  let buffer = '';
  // Fine regolare: [DONE] o finish_reason. Senza, la connessione è caduta (es. durante il ragionamento, che non arriva
  // in `content`) e il testo raccolto è parziale o vuoto: errore, non una risposta vuota.
  let finished = false;
  let usage: ChatUsage | undefined;
  let finishReason: string | undefined;
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (data === '[DONE]') finished = true;
    if (data === '' || data === '[DONE]') return;
    let chunk: StreamChunk;
    try {
      chunk = JSON.parse(data) as StreamChunk;
    } catch {
      throw new LlmError('Frammento di risposta del modello non leggibile');
    }
    if (chunk.error) {
      const code = chunk.error.code !== undefined && chunk.error.code !== null ? ` (${chunk.error.code})` : '';
      throw new LlmError(`Il modello ha risposto con un errore${code}: ${String(chunk.error.message ?? '').slice(0, 200)}`);
    }
    const reason = chunk.choices?.[0]?.finish_reason;
    if (reason) {
      finished = true;
      finishReason = reason;
    }
    usage = toUsage(chunk.usage) ?? usage;
    const delta = chunk.choices?.[0]?.delta;
    if (!delta) return;
    const thought = delta.reasoning_content ?? delta.reasoning;
    if (thought) onReasoning?.(thought);
    if (delta.content) {
      content += delta.content;
      onDelta?.(delta.content);
    }
    for (const [i, tc] of (delta.tool_calls ?? []).entries()) {
      const key = tc.index ?? i;
      const cur = calls.get(key) ?? { name: '', args: '' };
      if (tc.id) cur.id = tc.id;
      if (tc.function?.name) cur.name += tc.function.name;
      const a = tc.function?.arguments;
      if (typeof a === 'string') cur.args += a;
      else if (a && typeof a === 'object') cur.obj = a;
      calls.set(key, cur);
    }
  };
  if (!res.body) throw new LlmError('Risposta del modello vuota');
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(part, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      handle(buffer.slice(0, nl).replace(/\r$/, ''));
      buffer = buffer.slice(nl + 1);
    }
  }
  handle((buffer + decoder.decode()).trim());
  if (!finished) throw new LlmError('Connessione al modello interrotta prima della fine della risposta');
  const tool_calls: WireToolCall[] = [...calls.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, c]) => ({ ...(c.id ? { id: c.id } : {}), type: 'function', function: { name: c.name, arguments: c.obj ?? c.args } }));
  return {
    message: { role: 'assistant', content, ...(tool_calls.length ? { tool_calls } : {}) },
    ...(usage ? { usage } : {}),
    ...(finishReason ? { finishReason } : {}),
  };
}

/**
 * Qualunque endpoint con l'API Chat Completions di OpenAI: Ollama (`/v1`), vLLM, LocalAI,
 * OpenAI. Nessun SDK: una fetch, così la dipendenza dal fornitore resta zero.
 */
export class OpenAiCompatibleProvider implements LlmProvider {
  private readonly baseUrl: string;
  /** Falso dopo un 400 su `stream_options` (vLLM vecchi, proxy rigidi): niente token, ma la chat funziona. */
  private usageInStream = true;

  constructor(private readonly opts: OpenAiCompatibleOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
  }

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      ...(this.opts.apiKey ? { Authorization: `Bearer ${this.opts.apiKey}` } : {}),
    };
  }

  private networkError(e: unknown): LlmError {
    if (e instanceof LlmError) return e;
    if (e instanceof Error && e.name === 'TimeoutError') {
      return new LlmError(`Il modello non ha risposto entro ${Math.round(this.opts.timeoutMs / 1000)} s`);
    }
    // undici mette il motivo vero (ECONNREFUSED, UND_ERR_…) in cause.code.
    const code = e instanceof Error ? (e.cause as { code?: unknown } | undefined)?.code : undefined;
    return new LlmError(`Modello non raggiungibile${typeof code === 'string' ? ` (${code})` : ''}`);
  }

  private async request(path: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, { ...init, headers: this.headers(), signal });
    } catch (e) {
      throw this.networkError(e);
    }
    if (!res.ok) {
      // Il corpo può contenere dettagli utili (modello assente), mai la chiave: si riporta un estratto.
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      throw new LlmError(`Il modello ha risposto HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    }
    return res;
  }

  /**
   * In streaming: senza, la fetch di Node chiude dopo 300 s senza header (headersTimeout di
   * undici) e un modello su CPU può impiegarci di più. Il timeout complessivo resta timeoutMs.
   */
  async chat(req: ChatRequest): Promise<ChatResult> {
    const body = {
      model: this.opts.model,
      messages: req.messages.map(toWire),
      // Ragionamento acceso o deciso dal server: parametri «thinking»; spento: «instruct». Valori dalla scheda del
      // modello: con il ragionamento una temperatura bassa (quasi greedy) porta a ripetizioni senza fine.
      ...((req.thinking === false ? this.opts.sampling?.instruct : this.opts.sampling?.thinking) ?? { temperature: 0.1 }),
      stream: true,
      // Token usati nell'ultimo frammento (vLLM, OpenAI, Ollama): mostrati all'operatore.
      ...(this.usageInStream ? { stream_options: { include_usage: true } } : {}),
      ...(req.thinking !== undefined ? { chat_template_kwargs: { enable_thinking: req.thinking } } : {}),
      ...(req.tools?.length
        ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) }
        : {}),
      ...(req.tools?.length && req.toolChoice ? { tool_choice: req.toolChoice } : {}),
    };
    const signal = req.signal ? AbortSignal.any([AbortSignal.timeout(this.opts.timeoutMs), req.signal]) : AbortSignal.timeout(this.opts.timeoutMs);
    // Interruzione dell'operatore: errore proprio, non «non raggiungibile» né timeout.
    const aborted = (e: unknown): never => {
      throw req.signal?.aborted ? new LlmAbortedError() : e;
    };
    const post = (b: object) => this.request('/chat/completions', { method: 'POST', body: JSON.stringify(b) }, signal);
    const res = await post(body)
      .catch((e: unknown) => {
        if (!(e instanceof LlmError && e.message.includes('HTTP 400') && e.message.includes('stream_options'))) throw e;
        this.usageInStream = false;
        const rest: Record<string, unknown> = { ...body };
        delete rest.stream_options;
        return post(rest);
      })
      .catch(aborted);
    let out: StreamResult | undefined;
    try {
      // Alcuni server ignorano stream e rispondono con un JSON unico.
      if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
        out = await readStream(res, req.onDelta, req.onReasoning);
      } else {
        const json = (await res.json()) as { choices?: { message?: WireMessage; finish_reason?: string | null }[]; usage?: WireUsage };
        const choice = json.choices?.[0];
        const usage = toUsage(json.usage);
        if (choice?.message) out = { message: choice.message, ...(usage ? { usage } : {}), ...(choice.finish_reason ? { finishReason: choice.finish_reason } : {}) };
      }
    } catch (e) {
      aborted(e);
      throw this.networkError(e);
    }
    if (!out) throw new LlmError('Risposta del modello senza messaggio');
    const { message } = out;
    const toolCalls: ToolCall[] = (message.tool_calls ?? []).map((c, i) => ({
      id: c.id || `call_${i}`,
      name: c.function?.name ?? '',
      arguments: parseArguments(c.function?.arguments),
    }));
    return { content: message.content ?? '', toolCalls, ...(out.usage ? { usage: out.usage } : {}), ...(out.finishReason ? { finishReason: out.finishReason } : {}) };
  }

  async embed(model: string, texts: string[], timeoutMs = this.opts.timeoutMs): Promise<number[][]> {
    const signal = AbortSignal.timeout(timeoutMs);
    const res = await this.request('/embeddings', { method: 'POST', body: JSON.stringify({ model, input: texts }) }, signal);
    let data: { data?: { index?: number; embedding?: number[] }[] };
    try {
      data = (await res.json()) as typeof data;
    } catch (e) {
      throw this.networkError(e);
    }
    const items = [...(data.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (items.length !== texts.length || items.some((i) => !Array.isArray(i.embedding))) {
      throw new LlmError(`Embedding: attesi ${texts.length} vettori, ricevuti ${items.length}`);
    }
    return items.map((i) => i.embedding!);
  }

  async models(): Promise<string[]> {
    const res = await this.request('/models', { method: 'GET' }, AbortSignal.timeout(Math.min(this.opts.timeoutMs, 15_000)));
    let data: { data?: { id?: string }[] };
    try {
      data = (await res.json()) as typeof data;
    } catch (e) {
      throw this.networkError(e);
    }
    return (data.data ?? []).map((m) => m.id ?? '').filter(Boolean);
  }
}
