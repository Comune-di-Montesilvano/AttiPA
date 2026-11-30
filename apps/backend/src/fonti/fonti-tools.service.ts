import { HttpException, Injectable } from '@nestjs/common';
import { FONTE_AREE, type AssistantStep, type FonteArea } from '@attipa/shared-types';
import { parseToolDate } from '../norme/lookup.js';
import type { ToolOutcome } from '../tools/tinn-tools.service.js';
import { FontiService } from './fonti.service.js';
import { FONTI_VIGENTI, vigentiForModel } from './fonti-tools.js';

function optionalText(args: Record<string, unknown>, name: string): string | undefined {
  const v = args[name];
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string') throw new Error(`parametro ${name}: testo atteso`);
  return v.trim();
}

/** Strumento fonti_vigenti per assistente e MCP: argomenti del modello → FontiService → JSON. */
@Injectable()
export class FontiToolsService {
  constructor(private readonly fonti: FontiService) {}

  /** Esegue uno strumento; ogni errore diventa testo per il modello, mai un'eccezione. */
  async run(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const step: AssistantStep = { tool: name, params: args };
    try {
      if (name !== FONTI_VIGENTI) throw new Error(`strumento inesistente: ${name}`);
      const rawDate = optionalText(args, 'data');
      const data = rawDate === undefined ? undefined : parseToolDate(rawDate);
      if (data === null) throw new Error(`parametro data: «${rawDate}» non è una data (GG/MM/AAAA o AAAA-MM-GG)`);
      const area = optionalText(args, 'area');
      if (area !== undefined && !(FONTE_AREE as string[]).includes(area)) {
        throw new Error(`parametro area: «${area}» non valida (${FONTE_AREE.join(', ')})`);
      }
      step.params = { ...(data ? { data } : {}), ...(area ? { area } : {}) };
      const [v, c] = await Promise.all([this.fonti.vigenti(data, area as FonteArea | undefined), this.fonti.checklist(data)]);
      const checklist = area ? { ...c, items: c.items.filter((i) => i.area === area) } : c;
      step.rows = v.fonti.length + v.incarichi.length;
      return { text: vigentiForModel(v, checklist), step };
    } catch (e) {
      step.error = e instanceof HttpException || e instanceof Error ? e.message : String(e);
      return { text: JSON.stringify({ error: step.error }), step };
    }
  }
}
