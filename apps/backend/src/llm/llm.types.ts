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
}

/** LLM_THINKING: `auto` ragiona quando serve, `off` mai, `server` non invia il parametro. */
export type ThinkingMode = 'auto' | 'off' | 'server';

export interface ChatResult {
  content: string;
  toolCalls: ToolCall[];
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
