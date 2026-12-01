import { HttpException, Injectable } from '@nestjs/common';
import type { AssistantStep, DocumentKind } from '@attipa/shared-types';
import type { ToolOutcome } from '../tools/tinn-tools.service.js';
import { parseToolDate } from './lookup.js';
import { NormeService } from './norme.service.js';
import { NORME_ARTICOLO, NORME_CERCA, SEARCH_KINDS, SEARCH_LIMIT, articleForModel, searchForModel } from './norme-tools.js';

function text(args: Record<string, unknown>, name: string, opts: { required: boolean; min?: number; max?: number }): string | undefined {
  const v = args[name];
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw new Error(`parametro mancante: ${name}`);
    return undefined;
  }
  if (typeof v !== 'string' && typeof v !== 'number') throw new Error(`parametro ${name}: testo atteso`);
  const s = String(v).trim();
  if (opts.min && s.length < opts.min) throw new Error(`parametro ${name}: almeno ${opts.min} caratteri`);
  if (opts.max && s.length > opts.max) throw new Error(`parametro ${name}: al massimo ${opts.max} caratteri`);
  return s;
}

function date(args: Record<string, unknown>): string | undefined {
  const raw = text(args, 'data', { required: false });
  if (raw === undefined) return undefined;
  const d = parseToolDate(raw);
  if (!d) throw new Error(`parametro data: «${raw}» non è una data (GG/MM/AAAA o AAAA-MM-GG)`);
  return d;
}

/** Strumenti norme per assistente e MCP: argomenti del modello → NormeService → JSON. */
@Injectable()
export class NormeToolsService {
  constructor(private readonly norme: NormeService) {}

  /** Esegue uno strumento; ogni errore diventa testo per il modello, mai un'eccezione. */
  async run(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const step: AssistantStep = { tool: name, params: args };
    try {
      if (name === NORME_CERCA) {
        const domanda = text(args, 'domanda', { required: true, min: 2, max: 500 })!;
        const data = date(args);
        const tipo = text(args, 'tipo', { required: false });
        if (tipo !== undefined && !(SEARCH_KINDS as readonly string[]).includes(tipo)) {
          throw new Error(`parametro tipo: «${tipo}» non valido (${SEARCH_KINDS.join(', ')})`);
        }
        step.params = { domanda, ...(data ? { data } : {}), ...(tipo ? { tipo } : {}) };
        const { hits } = await this.norme.search(domanda, {
          ...(data ? { date: data } : {}),
          ...(tipo ? { kind: tipo as DocumentKind } : {}),
          limit: SEARCH_LIMIT,
        });
        step.rows = hits.length;
        // Data anteriore ai testi caricati: dirlo, invece di un elenco vuoto che sembra «nessuna norma».
        let note: string | undefined;
        if (hits.length === 0 && data) {
          const {
            hits: [later],
          } = await this.norme.search(domanda, { ...(tipo ? { kind: tipo as DocumentKind } : {}), limit: 1 });
          if (later) {
            note = `Nessun testo vigente al ${data}. Ci sono risultati in versioni successive (es. «${later.title}» vigente dal ${later.validFrom}): versioni precedenti non caricate.`;
          }
        }
        return { text: searchForModel(hits, note), step };
      }
      if (name === NORME_ARTICOLO) {
        const documento = text(args, 'documento', { required: true, max: 300 })!;
        const articolo = text(args, 'articolo', { required: true, max: 40 })!;
        const data = date(args);
        step.params = { documento, articolo, ...(data ? { data } : {}) };
        const a = await this.norme.article(documento, articolo, data);
        step.rows = 1;
        return { text: articleForModel(a), step };
      }
      throw new Error(`strumento inesistente: ${name}`);
    } catch (e) {
      step.error = e instanceof HttpException || e instanceof Error ? e.message : String(e);
      return { text: JSON.stringify({ error: step.error }), step };
    }
  }
}
