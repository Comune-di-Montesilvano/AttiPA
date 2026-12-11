import { HttpException, Injectable, Optional } from '@nestjs/common';
import type { AssistantStep, NotaCapitolo } from '@attipa/shared-types';
import { ChapterNotesService } from '../fonti/chapter-notes.service.js';
import type { ToolDefinition } from '../llm/llm.types.js';
import { TinnService, type TinnQueryDef, type TinnQueryResult } from '../tinn/tinn.service.js';
import { TINN_INFO_TOOL, TINN_SQL_TOOL, chapterRefs, coerceParams, queryForToolName, resultForModel, tinnTools } from './tinn-tools.js';

/** Righe chieste al gateway per uno strumento: al modello ne arrivano al massimo MAX_ROWS_TO_MODEL. */
export const QUERY_LIMIT = 500;

/** Strumenti Tinn disponibili in questo momento (elenco letto dal gateway). */
export interface TinnToolset {
  /** false se il gateway non risponde: nessuno strumento. */
  available: boolean;
  tools: ToolDefinition[];
  queries: TinnQueryDef[];
}

export interface ToolOutcome {
  /** Testo per il modello: risultato JSON o `{"error": …}`. */
  text: string;
  step: AssistantStep;
}

/** Strumenti sul DB Tinn, condivisi da assistente interno e server MCP. */
@Injectable()
export class TinnToolsService {
  constructor(
    private readonly tinn: TinnService,
    @Optional() private readonly notes?: ChapterNotesService,
  ) {}

  /** Note dell'ente valide oggi sui capitoli citati; un errore non blocca il risultato. */
  private async notesFor(name: string, args: Record<string, unknown>, result: TinnQueryResult): Promise<NotaCapitolo[]> {
    if (!this.notes) return [];
    try {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date());
      return await this.notes.forRefs(chapterRefs(name, args, result), today);
    } catch {
      return [];
    }
  }

  async backupDate(): Promise<string | null> {
    try {
      const { backupDate } = await this.tinn.info();
      const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(backupDate ?? '');
      return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : null;
    } catch {
      return null;
    }
  }

  async toolset(): Promise<TinnToolset> {
    try {
      // Viste assenti (gateway di una versione precedente): restano le query, senza tinn_sql.
      const [queries, views] = await Promise.all([this.tinn.listQueries(), Promise.resolve().then(() => this.tinn.listViews()).catch(() => null)]);
      return { available: true, tools: tinnTools(queries, views), queries };
    } catch {
      return { available: false, tools: [], queries: [] };
    }
  }

  /** Esegue uno strumento; ogni errore diventa testo per il modello, mai un'eccezione. */
  async run(toolset: TinnToolset, name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const step: AssistantStep = { tool: name, params: args };
    try {
      if (!toolset.tools.some((t) => t.name === name)) throw new Error(`strumento inesistente: ${name}`);
      if (name === TINN_INFO_TOOL) {
        const info = await this.tinn.info();
        step.rows = 1;
        return { text: JSON.stringify(info), step };
      }
      if (name === TINN_SQL_TOOL) {
        const sql = typeof args.sql === 'string' ? args.sql.trim() : '';
        if (!sql) throw new Error('parametro mancante: sql');
        const result = await this.tinn.runSql(sql, QUERY_LIMIT);
        step.rows = result.rows.length;
        step.truncated = result.truncated;
        return { text: resultForModel(result, await this.notesFor(name, args, result)), step };
      }
      const def = toolset.queries.find((q) => q.name === queryForToolName(name))!;
      const params = coerceParams(def, args);
      step.params = params;
      const result = await this.tinn.runQuery(def.name, params, QUERY_LIMIT);
      step.rows = result.rows.length;
      step.truncated = result.truncated;
      return { text: resultForModel(result, await this.notesFor(name, params, result)), step };
    } catch (e) {
      step.error = e instanceof HttpException || e instanceof Error ? e.message : String(e);
      return { text: JSON.stringify({ error: step.error }), step };
    }
  }
}
