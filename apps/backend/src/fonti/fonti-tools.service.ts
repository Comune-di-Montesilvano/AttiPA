import { HttpException, Injectable, Logger } from '@nestjs/common';
import { FONTE_AREE, type AssistantStep, type FonteArea } from '@attipa/shared-types';
import { parseToolDate } from '../norme/lookup.js';
import type { ToolOutcome } from '../tools/tinn-tools.service.js';
import { FontiService } from './fonti.service.js';
import { FONTI_VIGENTI, vigentiForModel } from './fonti-tools.js';

/** Errore negli argomenti del modello: il messaggio torna al modello. */
class ArgError extends Error {}

function optionalText(args: Record<string, unknown>, name: string): string | undefined {
  const v = args[name];
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string') throw new ArgError(`parametro ${name}: testo atteso`);
  return v.trim();
}

/** Strumento fonti_vigenti per assistente e MCP: argomenti del modello → FontiService → JSON. */
@Injectable()
export class FontiToolsService {
  private readonly log = new Logger('FontiToolsService');

  constructor(private readonly fonti: FontiService) {}

  /** Esegue uno strumento; ogni errore diventa testo per il modello, mai un'eccezione. */
  async run(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const step: AssistantStep = { tool: name, params: args };
    try {
      if (name !== FONTI_VIGENTI) throw new ArgError(`strumento inesistente: ${name}`);
      const rawDate = optionalText(args, 'data');
      const data = rawDate === undefined ? undefined : parseToolDate(rawDate);
      if (data === null) throw new ArgError(`parametro data: «${rawDate}» non è una data (GG/MM/AAAA o AAAA-MM-GG)`);
      const area = optionalText(args, 'area')?.toLowerCase();
      if (area !== undefined && !(FONTE_AREE as string[]).includes(area)) {
        throw new ArgError(`parametro area: «${area}» non valida (${FONTE_AREE.join(', ')})`);
      }
      step.params = { ...(data ? { data } : {}), ...(area ? { area } : {}) };
      const { vigenti, checklist } = await this.fonti.perModello(data, area as FonteArea | undefined);
      step.rows = vigenti.fonti.length + vigenti.incarichi.length;
      return { text: vigentiForModel(vigenti, checklist, area as FonteArea | undefined), step };
    } catch (e) {
      if (e instanceof ArgError || e instanceof HttpException) step.error = e.message;
      else {
        // Dettagli interni (SQL, colonne) solo nel log, mai al modello.
        this.log.error(`fonti_vigenti: ${e instanceof Error ? e.message : String(e)}`);
        step.error = "fonti dell'ente non disponibili per un errore interno";
      }
      return { text: JSON.stringify({ error: step.error }), step };
    }
  }
}
