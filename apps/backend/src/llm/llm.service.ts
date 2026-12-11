import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { LlmStatus } from '@attipa/shared-types';
import type { AppConfiguration } from '../config/configuration.js';
import { LlmError, type ChatRequest, type ChatResult, type LlmProvider, type ThinkingMode } from './llm.types.js';
import { OpenAiCompatibleProvider } from './openai-compatible.provider.js';

/** Testi per chiamata a /embeddings. */
export const EMBED_BATCH = 32;

/** Punto unico verso il modello: provider scelto da LLM_PROVIDER. */
@Injectable()
export class LlmService {
  private readonly cfg: AppConfiguration['llm'];
  private readonly provider: LlmProvider | null;
  /** Provider dell'embedding: lo stesso della chat, o uno proprio con LLM_EMBED_BASE_URL. */
  private readonly embedProvider: LlmProvider | null;

  constructor(config: ConfigService<AppConfiguration, true>) {
    this.cfg = config.get('llm', { infer: true });
    this.provider =
      this.cfg.provider === 'openai-compatible'
        ? new OpenAiCompatibleProvider({
            baseUrl: this.cfg.baseUrl,
            model: this.cfg.model,
            apiKey: this.cfg.apiKey,
            timeoutMs: this.cfg.timeoutMs,
            sampling: this.cfg.sampling,
          })
        : null;
    this.embedProvider =
      this.provider && this.cfg.embedBaseUrl
        ? new OpenAiCompatibleProvider({
            baseUrl: this.cfg.embedBaseUrl,
            model: this.cfg.embedModel,
            apiKey: this.cfg.embedApiKey || this.cfg.apiKey,
            timeoutMs: this.cfg.timeoutMs,
          })
        : this.provider;
  }

  /** Modello di embedding (LLM_EMBED_MODEL); vuoto = ricerca solo full-text. */
  get embedModel(): string {
    return this.cfg.embedModel;
  }

  /** Embedding a lotti di EMBED_BATCH testi; `timeoutMs` per chiamata (default LLM_TIMEOUT_MS). */
  async embed(texts: string[], timeoutMs?: number): Promise<number[][]> {
    if (!this.embedProvider) throw new LlmError(this.configError() ?? 'Provider non disponibile');
    if (!this.cfg.embedModel) throw new LlmError('LLM_EMBED_MODEL non configurato');
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH) {
      out.push(...(await this.embedProvider.embed(this.cfg.embedModel, texts.slice(i, i + EMBED_BATCH), timeoutMs)));
    }
    return out;
  }

  get maxSteps(): number {
    return this.cfg.maxSteps;
  }

  get thinking(): ThinkingMode {
    return this.cfg.thinking;
  }

  /** Debug (dev): richieste complete salvate nei giri. */
  get savePrompts(): boolean {
    return this.cfg.savePrompts;
  }

  /** Errore di configurazione, null se il provider è utilizzabile. */
  private configError(): string | null {
    if (!this.provider) return `LLM_PROVIDER '${this.cfg.provider}' non supportato (disponibile: openai-compatible)`;
    if (!this.cfg.model) return 'LLM_MODEL non configurato';
    return null;
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    const err = this.configError();
    if (err) throw new LlmError(err);
    return this.provider!.chat(req);
  }

  async status(): Promise<LlmStatus> {
    let endpoint: string;
    try {
      endpoint = new URL(this.cfg.baseUrl).host;
    } catch {
      endpoint = '(LLM_BASE_URL non valido)';
    }
    const base = { provider: this.cfg.provider, model: this.cfg.model, endpoint, embedModel: this.cfg.embedModel, reachable: false, modelAvailable: false };
    const err = this.configError();
    if (err) return { ...base, error: err };
    try {
      const models = await this.provider!.models();
      // Ollama elenca `qwen3:8b`; un modello configurato senza tag equivale a `:latest`.
      const wanted = this.cfg.model.includes(':') ? this.cfg.model : `${this.cfg.model}:latest`;
      const available = models.some((m) => m === this.cfg.model || m === wanted);
      return { ...base, reachable: true, modelAvailable: available, ...(available ? {} : { error: "Modello non presente sull'endpoint" }) };
    } catch (e) {
      return { ...base, error: e instanceof Error ? e.message : String(e) };
    }
  }
}
