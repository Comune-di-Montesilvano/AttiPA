# Backend norme (PR 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Modulo NestJS `norme`: leggi da Normattiva e regolamenti caricati, versioni con data di vigenza, chunk per articolo, embedding, ricerca ibrida, aggiornamento giornaliero delle leggi.

**Architecture:** Tre tabelle (`documents`, `document_versions`, `document_chunks`) da una migrazione. `NormeService` orchestra due client HTTP interni (docgen `POST /markdown`, normattiva-gateway `POST /fetch`) e `LlmService.embed`. Ricerca: full-text italiano + coseno pgvector esatto, fusione RRF in TypeScript. `@nestjs/schedule` per il controllo giornaliero.

**Tech Stack:** NestJS 12 ESM, TypeORM 1.1, Postgres 18 + pgvector, Vitest (unit + integration su Postgres temporaneo), `@nestjs/schedule` 12.

**Spec:** `docs/superpowers/specs/2026-11-28-norme-regolamenti-design.md` (sezioni «Backend: modulo norme», «LLM»).

## Global Constraints

- Schema solo da migrazioni; test di drift (`migrations.integration.spec.ts`) a scarto zero; uuid da `randomUUID()` dell'app.
- `||` e non `??` per le variabili d'ambiente (il compose passa stringhe vuote).
- Ogni rotta coperta dall'inventario `route-security.inventory.spec.ts`; rotte di scrittura `@Roles('admin')`.
- Embedding dallo stesso endpoint OpenAI-compatible della chat (`/v1/embeddings`), modello `LLM_EMBED_MODEL`; senza modello: solo full-text, stato visibile in `/llm/status`.
- Ricerca vigente alla data D: versioni `published` con `valid_from <= D`, la più recente per documento, documenti non archiviati.
- Leggi pubblicate senza revisione; regolamenti solo dopo revisione admin (bozza → pubblica).
- Testo Normattiva non ufficiale: `source = 'normattiva'` nelle risposte, l'avviso lo mostra il frontend (PR 5).
- `NORME_SYNC_HOUR` default 5, fuso `Europe/Rome`. Errori di una legge loggati, le altre proseguono.
- Dati reali mai nei test: fixture fittizie.
- Dipendenze all'ultima versione.

## Review Focus

- Markdown grande (codice civile ≈ 1,6 MB): salvataggio, chunk e `PUT` di una bozza oltre il limite JSON di Express (100 kB) → limite alzato a 10 MB, test con 1 MB.
- Endpoint embedding giù o lento alla pubblicazione: la pubblicazione riesce, chunk senza embedding (`embedded: false`), ricerca solo full-text per quei chunk; ricalcolo admin.
- Cambio di `LLM_EMBED_MODEL` (dimensione diversa): mai `<=>` tra vettori di modelli diversi (filtro `embedding_model`), nessun errore SQL.
- Normattiva corregge il testo senza cambiare `dataVigenza`: stessa data, hash diverso → aggiorna quella versione (non viola l'unicità).
- Query di ricerca fatta solo di stopword o con caratteri speciali (`"`, `:`, `&`): nessun errore 500 (`websearch_to_tsquery`).

---

### Task 1: Schema e entità

**Files:**
- Create: `apps/backend/src/entities/document.entity.ts`, `document-version.entity.ts`, `document-chunk.entity.ts`
- Create: `apps/backend/src/database/migrations/1795948800000-Norme.ts`
- Modify: `apps/backend/src/database/schema.list.ts`

**Interfaces:**
- Produces: `Document { id, kind: DocumentKind, title, reference, source: 'normattiva'|'upload', normattivaUrn: string|null, owner: string|null, createdBy, createdAt, archivedAt: Date|null }`; `DocumentVersion { id, documentId, validFrom: string|null (YYYY-MM-DD), status: 'draft'|'published', markdown, sourceHash, sourceMeta: Record<string,unknown>, original: Buffer|null, originalName, originalType, warnings: string[], createdBy, createdAt, publishedAt }`; `DocumentChunk { id, versionId, ordinal, heading, article: string|null, text, embedding: number[]|null, embeddingModel: string|null }`. `DocumentKind = 'legge'|'regolamento'|'modello'|'atto_tipo'` in shared-types.

- [ ] **Step 1:** Entità come da Interfaces. `normattiva_urn` unico (nullable); indice unico parziale `(document_id, valid_from) WHERE status = 'published'`; `document_chunks.version_id` FK `ON DELETE CASCADE`; `embedding` tipo `vector` senza dimensione; `owner`/`created_by` varchar(100) senza FK (Ruling: utenti AD possono non avere riga in `users`). Indice full-text a espressione `GIN (to_tsvector('italian', coalesce("heading",'') || ' ' || "text"))` creato dalla migrazione, dichiarato nell'entità con `@Index('IDX_document_chunks_fts', { synchronize: false })` (Ruling: al posto della colonna generata `tsv` della spec, stesso effetto senza metadati TypeORM per colonne generate).
- [ ] **Step 2:** Migrazione scritta a mano dalle query di `.cache/gen-migration.mjs` (nomi di vincoli e indici identici alle entità), `down()` che droppa le tre tabelle.
- [ ] **Step 3:** Run `docker compose exec -e DATABASE_URL=… backend pnpm exec vitest run integration global-setup` (stack dev). Expected: `migrations.integration.spec.ts` verde (drift vuoto, rollback dell'ultima).
- [ ] **Step 4:** Commit `feat(backend): tabelle documents, versioni e chunk delle norme`.

### Task 2: Chunk per articolo

**Files:**
- Create: `apps/backend/src/norme/chunks.ts`, `chunks.spec.ts`

**Interfaces:**
- Produces: `chunkMarkdown(md: string): { ordinal: number; heading: string; article: string | null; text: string }[]`; `MAX_CHUNK = 2000`.

- [ ] **Step 1: test** `chunks.spec.ts`:
  - `'# Reg\n\n## Capo I – Norme\n\n#### Art. 1 – Oggetto\n\n1. Testo.\n\n#### Art. 2-bis\n\nAltro.'` → 2 chunk: heading `'Capo I – Norme › Art. 1 – Oggetto'`, article `'1'`, text `'1. Testo.'`; secondo article `'2-bis'`.
  - testo prima del primo articolo (premesse) → chunk con `article: null`, heading = titolo `#` del documento.
  - `### Sezione` dentro un capo: percorso `'Capo I › Sezione II › Art. 3'`; un nuovo `##` azzera la sezione.
  - articolo di 5.000 caratteri in commi `1.`/`2.`/… → più chunk, tutti con lo stesso heading e article, ognuno ≤ `MAX_CHUNK` salvo un singolo paragrafo più lungo (tagliato a frasi).
  - `#### Art. unico` → article `'unico'`; articolo senza testo → nessun chunk vuoto.
- [ ] **Step 2:** Run `pnpm --filter backend exec vitest run norme/chunks`. Expected: FAIL (modulo assente).
- [ ] **Step 3:** Implementa `chunkMarkdown`: scansione per righe, livelli `#`…`####` come docgen/gateway, split per paragrafi vuoti accumulando fino a `MAX_CHUNK`.
- [ ] **Step 4:** Run stesso comando. Expected: PASS.
- [ ] **Step 5:** Commit `feat(backend): chunk delle norme per articolo`.

### Task 3: Client docgen, normattiva-gateway, embedding

**Files:**
- Create: `apps/backend/src/norme/docgen.client.ts`, `normattiva.client.ts`, `clients.spec.ts`
- Modify: `apps/backend/src/llm/llm.types.ts`, `openai-compatible.provider.ts`, `openai-compatible.provider.spec.ts`, `llm.service.ts`, `llm.service.spec.ts`, `apps/backend/src/config/configuration.ts`, `packages/shared-types/src/index.ts`

**Interfaces:**
- Produces: `DocgenClient.markdown(file: { name: string; data: Buffer }): Promise<{ markdown: string; warnings: string[] }>`; `NormattivaClient.fetch(ref: string, date?: string): Promise<{ urn, url, title, markdown, dataGU, codiceRedaz, dataVigenza, sha256 }>`; `LlmProvider.embed(model: string, texts: string[]): Promise<number[][]>`; `LlmService.embedModel: string` (vuoto = disattivo), `LlmService.embed(texts): Promise<number[][]>` (lotti da 32); `LlmStatus.embedModel: string`. Config: `normattivaGatewayUrl` (default `http://normattiva-gateway:8000`), `llm.embedModel` (`LLM_EMBED_MODEL`), `norme.syncHour` (`NORME_SYNC_HOUR`, default 5).

- [ ] **Step 1: test** (server HTTP locale come in `mcp.integration.spec.ts`):
  - docgen 200 → `{markdown, warnings}`; 422 `{detail:'PDF senza testo (scansione?)'}` → `UnprocessableEntityException` con quel testo; 400/413 → `BadRequestException`; connessione rifiutata → `ServiceUnavailableException('docgen non raggiungibile')`.
  - normattiva 200 → oggetto; 400 → `BadRequestException(detail)`; 404 → `NotFoundException(detail)`; 422 → `UnprocessableEntityException`; 502/503/rete → `ServiceUnavailableException`.
  - provider `embed`: POST `/embeddings` `{model, input}`, risposta con `data` in ordine inverso di `index` → vettori riordinati; HTTP 500 → `LlmError`.
  - `LlmService.embed` con 70 testi → 3 chiamate (32+32+6); senza `LLM_EMBED_MODEL` → `LlmError('LLM_EMBED_MODEL non configurato')`.
- [ ] **Step 2:** Run `pnpm --filter backend exec vitest run norme/clients llm`. Expected: FAIL.
- [ ] **Step 3:** Implementa sul modello di `TinnService.call` (fetch + `AbortSignal.timeout`, 120 s); docgen con `FormData` + `Blob`, nome file solo per l'estensione.
- [ ] **Step 4:** Run stesso comando. Expected: PASS.
- [ ] **Step 5:** Commit `feat(backend): client docgen e normattiva-gateway, embedding`.

### Task 4: Servizio e rotte norme

**Files:**
- Create: `apps/backend/src/norme/norme.module.ts`, `norme.service.ts`, `norme.controller.ts`, `dto/*.ts`, `references.ts`, `references.spec.ts`, `norme.integration.spec.ts`
- Create: `apps/backend/src/setup-app.ts` (ValidationPipe + `useBodyParser('json', { limit: '10mb' })`, usato da `main.ts` e dal test)
- Modify: `apps/backend/src/app.module.ts`, `main.ts`, `auth/route-security.inventory.spec.ts`, `packages/shared-types/src/index.ts`

**Interfaces:**
- Consumes: Task 1 entità, Task 2 `chunkMarkdown`, Task 3 client e `LlmService.embed`.
- Produces (rotte; tipi in shared-types `NormaSummary`, `NormaDetail`, `NormaVersionInfo`, `NormaDraft`):
  - `GET /norme?kind=&data=` → `NormaSummary[]` `{id, kind, title, reference, source, validFrom, versionId}` dei documenti con versione vigente; per admin anche quelli con sola bozza (`validFrom: null`, `draft: true`).
  - `GET /norme/:id?data=` → `NormaDetail` `{…summary, markdown, versions: NormaVersionInfo[]}` (bozze solo per admin; 404 se nessuna versione vigente e utente non admin).
  - `GET /norme/versioni/:id` (admin) → `NormaDraft` `{id, documentId, status, validFrom, title, reference, markdown, warnings, articles: string[]}`.
  - `POST /norme/normattiva {ref, reference?}` (admin) → `NormaDetail` pubblicata; 409 se l'URN c'è già.
  - `POST /norme/upload` multipart `file` + `documentId?` (admin, max 20 MB) → `NormaDraft`.
  - `PUT /norme/versioni/:id {title?, reference?, validFrom?, markdown?}` (admin, solo bozze; 409 se pubblicata).
  - `POST /norme/versioni/:id/pubblica` (admin) → `{versionId, chunks, embedded: boolean}`; 400 senza `validFrom`; 409 se già pubblicata una versione con la stessa data.
  - `DELETE /norme/versioni/:id` (admin, solo bozze); `POST /norme/:id/archivia` (admin).
  - `POST /norme/normattiva/aggiorna` (admin) → `{checked, updated, errors: {title, error}[]}`.
  - `POST /norme/embedding/ricalcola` (admin) → `{chunks, embedded}`.
  - `NormeService.syncNormattiva(): Promise<{checked, updated, errors}>` (usato da Task 6).

- [ ] **Step 1: test** `references.spec.ts`: `referenceFromUrn('urn:nir:stato:decreto.legislativo:2023-03-31;36')` → `'D.Lgs. 31/03/2023, n. 36'`; `legge` → `'L.'`, `decreto.legge` → `'D.L.'`, `decreto.del.presidente.della.repubblica` → `'D.P.R.'`, `regio.decreto` → `'R.D.'`; tipo sconosciuto → tipo con i punti sostituiti da spazi; `vigenzaDate('20261128')` → `'2026-11-28'`.
- [ ] **Step 2: test** `norme.integration.spec.ts` (app completa, DB temporaneo, docgen/gateway/LLM finti su porte locali, login mock admin e operator):
  - Normattiva: `POST /norme/normattiva` → 201 pubblicata, chunk creati con embedding; stesso URN → 409; operator → 403.
  - Upload: RTF finto → bozza con warnings; `GET /norme` da operator non la vede; admin sì con `draft: true`; `PUT` con markdown da 1 MB → 200; pubblica senza data → 400; con data → `{embedded: true}`; seconda bozza con la stessa data → pubblica 409; `PUT` su pubblicata → 409.
  - Vigenza: due versioni (2025-01-01, 2026-01-01): `GET /norme/:id?data=2025-06-01` → prima, senza data → seconda, `data=2024-01-01` → 404.
  - Embedding giù (LLM finto risponde 500) → pubblica 201 `{embedded: false}`; ricalcola dopo il ripristino → `embedded` = chunk.
  - Aggiorna: gateway finto con `dataVigenza` nuova → nuova versione; stessa data hash diverso → markdown della versione aggiornato, nessuna versione nuova; gateway in errore per una legge → `errors` con quella, l'altra aggiornata.
  - Archivia → sparisce da `GET /norme`.
- [ ] **Step 3:** Run `pnpm --filter backend exec vitest run norme`. Expected: FAIL.
- [ ] **Step 4:** Implementa. Pubblicazione: chunk in transazione; embedding dopo, a lotti, fuori transazione, errore → log e `embedded: false`. Testo da embeddare: `title\nheading\ntext`. Upload: documento nuovo `kind = 'regolamento'` con titolo dal primo `# ` o dal nome del file; `sourceHash` = sha256 del file; originale in `bytea`. `:id` con `ParseUUIDPipe`; `cerca` e `versioni` dichiarate prima di `:id`. Snapshot dell'inventario aggiornato (`roles=admin` sulle scritture).
- [ ] **Step 5:** Run stesso comando + `route-security`. Expected: PASS.
- [ ] **Step 6:** Commit `feat(backend): modulo norme con leggi Normattiva e regolamenti`.

### Task 5: Ricerca ibrida

**Files:**
- Create: `apps/backend/src/norme/search.ts` (fusione RRF pura), `search.spec.ts`
- Modify: `norme.service.ts`, `norme.controller.ts`, `norme.integration.spec.ts`, `packages/shared-types/src/index.ts`

**Interfaces:**
- Produces: `rrf(lists: string[][], k = 60): { id: string; score: number }[]`; `NormeService.search(q: string, opts: { date?: string; kind?: DocumentKind; limit?: number }): Promise<NormaSearchHit[]>` con `NormaSearchHit { documentId, title, reference, kind, source, versionId, validFrom, heading, article, text, score }`; rotta `GET /norme/cerca?q=&data=&kind=&limit=` (tutti, `limit` 1–20, default 8).

- [ ] **Step 1: test** `search.spec.ts`: id in testa a entrambe le liste primo; id in una sola lista dopo quelli in entrambe a pari rango; liste vuote → `[]`.
- [ ] **Step 2: test** integration: parola presente → hit con articolo e heading; solo semantico (LLM finto con lo stesso vettore per «compensi tecnici» e per un articolo sugli incentivi senza quelle parole) → hit; versione non vigente alla data esclusa; `kind=regolamento` filtra; senza `LLM_EMBED_MODEL` → solo full-text, nessun errore; q = `"il" & : "` → 200 (eventualmente vuoto); chunk con `embedding_model` diverso esclusi dal coseno.
- [ ] **Step 3:** Run `pnpm --filter backend exec vitest run norme`. Expected: FAIL.
- [ ] **Step 4:** Implementa: CTE delle versioni vigenti (`DISTINCT ON (document_id) … ORDER BY document_id, valid_from DESC`), top 50 full-text (`websearch_to_tsquery('italian', $q)`, `ts_rank`, stessa espressione dell'indice) e top 50 coseno (`embedding <=> $vec::vector`, `embedding_model = $model`), `rrf`, primi `limit` con i dati dei chunk. Errore dell'embedding della domanda → solo full-text.
- [ ] **Step 5:** Run stesso comando. Expected: PASS.
- [ ] **Step 6:** Commit `feat(backend): ricerca ibrida nelle norme`.

### Task 6: Aggiornamento giornaliero e cablaggio

**Files:**
- Create: `apps/backend/src/norme/norme.scheduler.ts`, `norme.scheduler.spec.ts`
- Modify: `apps/backend/package.json` (`@nestjs/schedule`), `pnpm-lock.yaml`, `norme.module.ts`, `app.module.ts`, `docker-compose.yml` (backend: `NORMATTIVA_GATEWAY_URL`, `LLM_EMBED_MODEL`, `NORME_SYNC_HOUR`), `.env.example`, `README.md`, `CLAUDE.md`, `scripts/smoke-stack.sh` (`GET /api/norme` autenticato → 200)

**Interfaces:**
- Consumes: `NormeService.syncNormattiva()`.
- Produces: `NormeScheduler` con `CronJob` `0 0 <syncHour> * * *`, `timeZone: 'Europe/Rome'`, registrato in `onModuleInit` via `SchedulerRegistry`; esecuzioni non sovrapposte (flag in corso).

- [ ] **Step 1: test** `norme.scheduler.spec.ts`: con `NORME_SYNC_HOUR=7` il job registrato ha `cronTime.source` `'0 0 7 * * *'`; `run()` chiama `syncNormattiva` una volta anche se invocato due volte in parallelo; un'eccezione di `syncNormattiva` è loggata e non propagata.
- [ ] **Step 2:** Run `pnpm --filter backend exec vitest run norme/norme.scheduler`. Expected: FAIL.
- [ ] **Step 3:** `pnpm --filter backend add @nestjs/schedule@latest`; implementa; `ScheduleModule.forRoot()` in `AppModule`.
- [ ] **Step 4:** Run `pnpm --filter backend test` e `pnpm lint`. Expected: PASS.
- [ ] **Step 5:** Smoke: build delle immagini di produzione e `scripts/smoke-stack.sh`. Expected: tutti i passi OK, compreso quello delle norme.
- [ ] **Step 6:** Commit `feat(backend): aggiornamento giornaliero delle leggi e cablaggio norme`.
