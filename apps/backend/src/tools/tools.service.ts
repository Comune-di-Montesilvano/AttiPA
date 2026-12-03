import { Injectable } from '@nestjs/common';
import { DEFAULT_CONTEXT_PROFILE, type ContextProfile } from '@attipa/shared-types';
import type { ToolDefinition } from '../llm/llm.types.js';
import { FONTI_PREFIX, FONTI_TOOLS } from '../fonti/fonti-tools.js';
import { FontiToolsService } from '../fonti/fonti-tools.service.js';
import { NORMATTIVA_SCARICA, NORME_PREFIX, NORME_TOOLS } from '../norme/norme-tools.js';
import { NormeToolsService } from '../norme/norme-tools.service.js';
import { TinnToolsService, type TinnToolset, type ToolOutcome } from './tinn-tools.service.js';

/** Strumenti disponibili in questo momento: Tinn (se il gateway risponde), norme e fonti dell'ente. */
export interface Toolset {
  tinnAvailable: boolean;
  tools: ToolDefinition[];
  tinn: TinnToolset;
}

/** Tutti gli strumenti del modello, condivisi da assistente interno e server MCP. */
@Injectable()
export class ToolsService {
  constructor(
    private readonly tinn: TinnToolsService,
    private readonly norme: NormeToolsService,
    private readonly fonti: FontiToolsService,
  ) {}

  async toolset(): Promise<Toolset> {
    const tinn = await this.tinn.toolset();
    return { tinnAvailable: tinn.available, tools: [...tinn.tools, ...NORME_TOOLS, ...FONTI_TOOLS], tinn };
  }

  /** Data del backup Tinn in uso («27/11/2026 04:01», ora del file), null se il gateway non risponde. */
  backupDate(): Promise<string | null> {
    return this.tinn.backupDate();
  }

  /** `profile`: quanto testo delle norme mandare al modello (assistente o token MCP). */
  run(toolset: Toolset, name: string, args: Record<string, unknown>, profile: ContextProfile = DEFAULT_CONTEXT_PROFILE): Promise<ToolOutcome> {
    if (name.startsWith(NORME_PREFIX) || name === NORMATTIVA_SCARICA) return this.norme.run(name, args, profile);
    if (name.startsWith(FONTI_PREFIX)) return this.fonti.run(name, args);
    if (toolset.tinn.tools.some((t) => t.name === name)) return this.tinn.run(toolset.tinn, name, args);
    const error = `strumento inesistente: ${name}`;
    return Promise.resolve({ text: JSON.stringify({ error }), step: { tool: name, params: args, error } });
  }
}
