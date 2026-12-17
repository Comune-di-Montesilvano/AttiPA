import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { NORMATTIVA_SCARICA } from '../norme/norme-tools.js';
import { McpServer, createMcpHandler, fromJsonSchema, type McpHttpHandler, type McpRequestContext } from '@modelcontextprotocol/server';
import { ContextSettingsService } from '../tools/context-settings.service.js';
import { ToolsService } from '../tools/tools.service.js';
import type { TokenPrincipal } from '../tokens/tokens.service.js';

/** Istruzioni per il modello del client MCP: le stesse regole dell'assistente interno. */
export const MCP_INSTRUCTIONS = [
  'Strumenti in sola lettura sulla contabilità (gestionale Tinn) e sulle norme (leggi e regolamenti) di un Comune italiano.',
  'Cifre contabili solo dai risultati degli strumenti, mai stimate. Importi nel formato 1.234,56 €.',
  'I dati sono quelli del backup notturno: indicarne la data (strumento tinn_info).',
  'Capitoli con CUP, «PNRR» o «CAP. E nnnnn» nella descrizione sono fondi vincolati a un\'entrata: segnalarlo.',
  'Norme: citare sempre estremi e articolo, usare la versione vigente alla data dell\'atto (parametro data); leggi da Normattiva (CC BY 4.0, citare la fonte), testo non ufficiale: fa fede la Gazzetta Ufficiale.',
  'Norme, contesto su richiesta: norme_cerca dà estratti del corpo delle leggi; il testo con norme_articolo (per comma se lungo), la struttura e gli allegati con norme_indice; allegati e norme transitorie nella ricerca solo con «includi», se servono.',
  'Norme in contrasto: prevale la più recente (e la speciale sulla generale). Un risultato con «modifica» è un testo che cambia un\'altra legge: leggere il testo vigente dell\'articolo modificato. Su un comma leggere anche i commi_collegati e le clausole «restano ferme» o «fatto salvo» dell\'articolo prima di concludere. Un comma che da una data già passata aggiorna un altro comma («a decorrere dal…, il divieto di cui al comma 1 è riferito a…») prevale su quello; vigente_dal è la data della versione dell\'atto, non del singolo comma.',
  'Premesse degli atti: estremi delle fonti dell\'ente e degli incarichi solo da fonti_vigenti alla data dell\'atto (citazione restituita), articoli e testo da norme_*; segnalare le fonti mancanti o in continuità (es. esercizio provvisorio).',
  'Parametri «%» = tutti. I risultati contengono dati personali (creditori, nomi negli incarichi): non diffonderli.',
].join('\n');

/**
 * Server MCP (Streamable HTTP) sugli strumenti Tinn e norme. Un'istanza di McpServer per richiesta
 * (stateless): la factory legge l'elenco delle query dal gateway, così una query nuova in
 * whitelist compare subito. Protocollo 2026-07-28 e, in fallback stateless, i client 2025.
 */
@Injectable()
export class McpService implements OnModuleDestroy {
  private readonly logger = new Logger(McpService.name);
  readonly handler: McpHttpHandler;

  constructor(
    private readonly tools: ToolsService,
    private readonly settings: ContextSettingsService,
  ) {
    this.handler = createMcpHandler((ctx) => this.server(ctx), {
      // Nessuna notifica intermedia: una risposta JSON per richiesta.
      responseMode: 'json',
      onerror: (e) => this.logger.warn(`MCP: ${e.message}`),
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.handler.close();
  }

  private async server(ctx: McpRequestContext): Promise<McpServer> {
    const principal = ctx.authInfo?.extra?.['principal'] as TokenPrincipal | undefined;
    const server = new McpServer(
      { name: 'attipa', version: process.env['APP_VERSION'] || 'dev' },
      { instructions: MCP_INSTRUCTIONS, maxToolInputElements: 100 },
    );
    const [toolset, profile] = await Promise.all([this.tools.toolset(), this.settings.forToken(principal?.contextProfile)]);
    for (const t of toolset.tools) {
      server.registerTool(
        t.name,
        {
          description: t.description,
          inputSchema: fromJsonSchema<Record<string, unknown>>(t.parameters),
          annotations:
            t.name === NORMATTIVA_SCARICA
              ? { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
              : { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        },
        async (args: Record<string, unknown>) => {
          const out = await this.tools.run(toolset, t.name, args ?? {}, profile);
          // Chi e cosa, mai parametri o risultati (dati personali).
          this.logger.log(`MCP: ${principal?.username ?? '?'} → ${t.name}${out.step.error ? ' (errore)' : ''}`);
          return { content: [{ type: 'text' as const, text: out.text }], ...(out.step.error ? { isError: true } : {}) };
        },
      );
    }
    return server;
  }
}
