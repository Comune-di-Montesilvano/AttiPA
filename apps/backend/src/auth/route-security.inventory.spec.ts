import 'reflect-metadata';
import { beforeAll, describe, expect, it } from 'vitest';
import { countControllerDecorators, listControllers, listRoutes, type RouteInfo } from '../common/testing/controller-routes.js';

/**
 * Inventario autorizzazioni di TUTTE le route HTTP.
 *
 * Le guard sono globali (APP_GUARD JwtAuthGuard + RolesGuard in app.module.ts):
 * una route è protetta solo dai metadata `@Public()`/`@Roles()`. Questo spec li
 * legge da ogni controller e fallisce se una route diventa pubblica senza essere
 * in allowlist o se cambia la tabella (snapshot inline: ogni cambio di
 * autorizzazione compare nel diff della PR).
 */

const key = (r: Pick<RouteInfo, 'method' | 'path'>) => `${r.method} ${r.path}`;

// Route pubbliche ammesse. Ogni aggiunta va motivata.
const PUBLIC_ALLOWLIST = [
  'GET /', // health
  'GET /version',
  'POST /auth/login',
  // Niente JWT operatore: McpController verifica il token personale (TokensService.verify),
  // 401 senza token valido, 404 se MCP_ENABLED non è true (mcp.controller.spec.ts).
  'ALL /mcp',
];

describe('Inventario sicurezza route', () => {
  let routes: RouteInfo[];

  beforeAll(async () => {
    routes = await listRoutes();
  }, 60000);

  it('scansiona tutti i controller', async () => {
    // Contro il falso verde: se la lettura dei metadata fallisce la tabella è vuota.
    expect((await listControllers()).length).toBe(countControllerDecorators());
    expect(routes.map(key)).toContain('GET /tinn/info');
  });

  it('le route pubbliche sono solo quelle ammesse', () => {
    expect(routes.filter((r) => r.isPublic).map(key).sort()).toEqual([...PUBLIC_ALLOWLIST].sort());
  });

  it('tabella autorizzazioni', () => {
    const table = routes
      .map((r) => `${key(r)} | ${r.isPublic ? 'public' : 'auth'} | roles=${r.roles.join(',') || '-'} | guards=${r.guards.join(',') || '-'}`)
      .join('\n');
    expect('\n' + table + '\n').toMatchInlineSnapshot(`
      "
      GET / | public | roles=- | guards=-
      GET /assistant/conversazioni | auth | roles=- | guards=-
      POST /assistant/conversazioni | auth | roles=- | guards=-
      DELETE /assistant/conversazioni/:id | auth | roles=- | guards=-
      GET /assistant/conversazioni/:id | auth | roles=- | guards=-
      PATCH /assistant/conversazioni/:id | auth | roles=- | guards=-
      POST /assistant/conversazioni/:id/atto | auth | roles=- | guards=-
      PUT /assistant/conversazioni/:id/bozza | auth | roles=- | guards=-
      POST /assistant/conversazioni/:id/coda | auth | roles=- | guards=-
      DELETE /assistant/conversazioni/:id/coda/:itemId | auth | roles=- | guards=-
      POST /assistant/conversazioni/:id/coda/invia-subito | auth | roles=- | guards=-
      POST /assistant/conversazioni/:id/documenti | auth | roles=- | guards=-
      DELETE /assistant/conversazioni/:id/documenti/:numero | auth | roles=- | guards=-
      PUT /assistant/conversazioni/:id/documenti/:numero | auth | roles=- | guards=-
      POST /assistant/conversazioni/:id/documenti/:numero/annulla | auth | roles=- | guards=-
      POST /assistant/conversazioni/:id/documenti/:numero/approva | auth | roles=- | guards=-
      GET /assistant/conversazioni/:id/documenti/:numero/rtf | auth | roles=- | guards=-
      GET /assistant/conversazioni/:id/giri/:giroId | auth | roles=- | guards=-
      POST /assistant/conversazioni/:id/interrompi | auth | roles=- | guards=-
      GET /assistant/conversazioni/:id/live | auth | roles=- | guards=-
      POST /assistant/conversazioni/:id/messaggi | auth | roles=- | guards=-
      GET /assistant/conversazioni/:id/messaggi/:mid/rtf | auth | roles=- | guards=-
      POST /assistant/conversazioni/:id/messaggi/stream | auth | roles=- | guards=-
      GET /assistant/impostazioni | auth | roles=- | guards=-
      PUT /assistant/impostazioni | auth | roles=admin | guards=-
      GET /assistant/impostazioni/conservazione | auth | roles=- | guards=-
      PUT /assistant/impostazioni/conservazione | auth | roles=admin | guards=-
      POST /auth/login | public | roles=- | guards=-
      GET /auth/me | auth | roles=- | guards=-
      GET /fonti | auth | roles=- | guards=-
      POST /fonti | auth | roles=admin | guards=-
      DELETE /fonti/:id | auth | roles=admin | guards=-
      PATCH /fonti/:id | auth | roles=admin | guards=-
      GET /fonti/:id/versioni | auth | roles=- | guards=-
      POST /fonti/:id/versioni | auth | roles=admin | guards=-
      GET /fonti/catalogo | auth | roles=- | guards=-
      GET /fonti/checklist | auth | roles=- | guards=-
      GET /fonti/configurazione | auth | roles=admin | guards=-
      POST /fonti/configurazione | auth | roles=admin | guards=-
      GET /fonti/ente | auth | roles=- | guards=-
      PUT /fonti/ente | auth | roles=admin | guards=-
      POST /fonti/ente/dati | auth | roles=admin | guards=-
      DELETE /fonti/ente/dati/:id | auth | roles=admin | guards=-
      GET /fonti/incarichi | auth | roles=- | guards=-
      POST /fonti/incarichi | auth | roles=admin | guards=-
      PUT /fonti/incarichi/:id | auth | roles=admin | guards=-
      GET /fonti/note-capitoli | auth | roles=- | guards=-
      POST /fonti/note-capitoli | auth | roles=admin | guards=-
      DELETE /fonti/note-capitoli/:id | auth | roles=admin | guards=-
      PUT /fonti/note-capitoli/:id | auth | roles=admin | guards=-
      GET /fonti/strutture | auth | roles=- | guards=-
      POST /fonti/strutture | auth | roles=admin | guards=-
      DELETE /fonti/strutture/:id | auth | roles=admin | guards=-
      PUT /fonti/strutture/:id | auth | roles=admin | guards=-
      DELETE /fonti/versioni/:id | auth | roles=admin | guards=-
      PUT /fonti/versioni/:id | auth | roles=admin | guards=-
      GET /fonti/vigenti | auth | roles=- | guards=-
      GET /llm/status | auth | roles=- | guards=-
      ALL /mcp | public | roles=- | guards=-
      GET /norme | auth | roles=- | guards=-
      GET /norme/:id | auth | roles=- | guards=-
      POST /norme/:id/archivia | auth | roles=admin | guards=-
      GET /norme/catalogo | auth | roles=- | guards=-
      POST /norme/catalogo/riprova | auth | roles=admin | guards=-
      GET /norme/cerca | auth | roles=- | guards=-
      POST /norme/embedding/ricalcola | auth | roles=admin | guards=-
      POST /norme/normattiva | auth | roles=admin | guards=-
      POST /norme/normattiva/aggiorna | auth | roles=admin | guards=-
      POST /norme/upload | auth | roles=admin | guards=-
      DELETE /norme/versioni/:id | auth | roles=admin | guards=-
      GET /norme/versioni/:id | auth | roles=admin | guards=-
      PUT /norme/versioni/:id | auth | roles=admin | guards=-
      GET /norme/versioni/:id/originale | auth | roles=- | guards=-
      POST /norme/versioni/:id/pubblica | auth | roles=admin | guards=-
      GET /norme/versioni/:id/testo | auth | roles=- | guards=-
      GET /tinn/info | auth | roles=- | guards=-
      GET /tokens | auth | roles=- | guards=-
      POST /tokens | auth | roles=- | guards=-
      DELETE /tokens/:id | auth | roles=- | guards=-
      PATCH /tokens/:id | auth | roles=- | guards=-
      GET /version | public | roles=- | guards=-
      "
    `);
  });
});
