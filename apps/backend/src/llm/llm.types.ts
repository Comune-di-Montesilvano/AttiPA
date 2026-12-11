/** Chiamata a uno strumento richiesta dal modello. */
export interface ToolCall {
  id: string;
  name: string;
  /** Argomenti già decodificati dal JSON del modello. */
  arguments: Record<string, unknown>;
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

/** Parametro di uno strumento (sottoinsieme di JSON Schema). */
export interface ToolParameter {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array';
  description?: string;
  enum?: string[];
  /** Elementi di un parametro `array`. */
  items?: { type: 'string'; enum?: string[] };
}

/** Strumento offerto al modello (parametri in JSON Schema). */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, ToolParameter>;
    required: string[];
  };
}

export interface ChatRequest {
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  /** Ragionamento del modello (Qwen3 su vLLM): indicato = chiesto o escluso; assente = decide il server. */
  thinking?: boolean;
  /** 'none': strumenti presenti (inizio della richiesta invariato) ma il modello non può chiamarli. */
  toolChoice?: 'none';
  /** Frammenti del testo man mano che il modello lo scrive (risposta in streaming all'operatore). */
  onDelta?: (text: string) => void;
  /** Frammenti del ragionamento (vLLM `reasoning_content`, Ollama/vLLM recenti `reasoning`). */
  onReasoning?: (text: string) => void;
  /** Interruzione dal chiamante (operatore): LlmAbortedError. */
  signal?: AbortSignal;
}

/** Token usati da una chiamata, se il server li dichiara. */
export interface ChatUsage {
  prompt: number;
  completion: number;
  /** Parte di `completion` spesa nel ragionamento. */
  reasoning?: number;
}

/** LLM_THINKING: `auto` ragiona quando serve, `off` mai, `server` non invia il parametro. */
export type ThinkingMode = 'auto' | 'off' | 'server';

/** Parametri di campionamento ammessi (nomi del corpo Chat Completions; top_k, min_p, repetition_penalty: vLLM e simili). */
export const SAMPLING_KEYS = ['temperature', 'top_p', 'top_k', 'min_p', 'presence_penalty', 'repetition_penalty'] as const;
export type SamplingParams = Partial<Record<(typeof SAMPLING_KEYS)[number], number>>;

/** Campionamento per modalità: con ragionamento (anche quando lo decide il server) e senza. */
export interface Sampling {
  thinking?: SamplingParams;
  instruct?: SamplingParams;
}

export interface ChatResult {
  content: string;
  toolCalls: ToolCall[];
  usage?: ChatUsage;
  /** stop, length (limite di token), tool_calls… */
  finishReason?: string;
}

/** Un fornitore di modelli: il resto del backend non sa quale c'è dietro. */
export interface LlmProvider {
  chat(req: ChatRequest): Promise<ChatResult>;
  /** Modelli offerti dall'endpoint. */
  models(): Promise<string[]>;
  /** Un vettore per testo, nello stesso ordine. */
  embed(model: string, texts: string[], timeoutMs?: number): Promise<number[][]>;
}

export class LlmError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmError';
  }
}

/** Risposta interrotta dall'operatore: non è un guasto del modello. */
export class LlmAbortedError extends LlmError {
  constructor() {
    super('Risposta interrotta');
    this.name = 'LlmAbortedError';
  }
}
