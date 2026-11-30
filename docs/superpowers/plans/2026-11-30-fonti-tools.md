# Strumento fonti_vigenti Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** L'assistente e i client MCP ottengono gli estremi delle fonti dell'ente e gli incarichi in vigore a una data (`fonti_vigenti`), cercano anche nei piani (`norme_cerca tipo: piano`) e il prompt impone di usare solo quegli estremi nelle premesse.

**Architecture:** Come gli strumenti norme: definizione + formattazione pura in `fonti/fonti-tools.ts`, esecuzione in `fonti/fonti-tools.service.ts` (errori → JSON per il modello), instradamento per prefisso `fonti_` in `ToolsService`. I dati vengono da `FontiService.vigenti` e `FontiService.checklist` (PR #22).

**Tech Stack:** NestJS 12, Vitest, shared-types.

**Spec:** `docs/superpowers/specs/2026-11-29-fonti-ente-design.md` (sezione «Strumento per l'assistente e MCP», PR 2).

## Global Constraints

- Risultato per il modello entro `MAX_CHARS_TO_MODEL` (15.000 caratteri).
- I nomi delle persone degli incarichi vanno al modello solo tramite `fonti_vigenti`.
- Prompt: per le premesse usare solo estremi restituiti dagli strumenti; segnalare le fonti mancanti.
- Testi in italiano; date per il modello in GG/MM/AAAA dove sono testo, ISO nei campi `vigente_dal`/`vigente_al`.

## Review Focus

- Ente non configurato: lo strumento risponde con l'avviso «Impostare tipo e nome dell'ente», non con un errore.
- Molte fonti e incarichi: il JSON resta sotto 15.000 caratteri tagliando dalla coda con una nota che invita a filtrare per area.
- `area` non valida o `data` non data: errore leggibile per il modello, nessuna eccezione.
- Nessuna fonte caricata: elenco `mancanti` popolato con le voci obbligatorie mancanti o scadute.
- Strumento disponibile anche con tinn-gateway giù (come le norme).

---

### Task 1: formattazione e servizio `fonti_vigenti`

**Files:**
- Modify: `packages/shared-types/src/index.ts` (aggiungere `FONTE_AREE: FonteArea[]`)
- Modify: `apps/backend/src/fonti/dto/fonti.dto.ts` (usare `FONTE_AREE` al posto di `AREE`)
- Create: `apps/backend/src/fonti/fonti-tools.ts`, `apps/backend/src/fonti/fonti-tools.service.ts`
- Test: `apps/backend/src/fonti/fonti-tools.spec.ts`

**Interfaces:**
- Produces: `FONTI_VIGENTI = 'fonti_vigenti'`, `FONTI_PREFIX = 'fonti_'`, `FONTI_TOOLS: ToolDefinition[]` (parametri `data?`, `area?` con enum `FONTE_AREE`); `vigentiForModel(v: VigentiResponse, c: ChecklistResponse): string`; `FontiToolsService.run(name, args): Promise<ToolOutcome>`.
- JSON per il modello: `{ data, fonti: [{nome, area, stato, citazione, vigente_dal, vigente_al, avvisi?}], incarichi: [{ruolo, persona, struttura, interim, citazione, scadenza}], mancanti: [nome…] (voci con stato mancante o scaduta), avvisi?: [...] (avvisi generali della checklist), nota? }`.

- [ ] Test `vigentiForModel`: citazione e incarico riportati; `mancanti` dalle voci mancanti/scadute; con 200 fonti finte il risultato è ≤ 15.000 caratteri e ha `nota` con «area».
- [ ] Test `FontiToolsService.run`: data GG/MM/AAAA convertita e passata a `vigenti`/`checklist` con l'area; `step.params` normalizzati, `step.rows` = fonti + incarichi; area non valida → `{error}` con «area»; nome sconosciuto → `{error}`.
- [ ] RED, implementazione, GREEN; commit `feat(backend): strumento fonti_vigenti`.

### Task 2: instradamento, `norme_cerca tipo: piano`, prompt

**Files:**
- Modify: `apps/backend/src/tools/tools.service.ts`, `tools.module.ts` (import `FontiModule`), `norme/norme-tools.ts` (`SEARCH_KINDS` con `piano`, descrizione), `norme/norme-tools.service.ts` (messaggio di errore con tutti i tipi), `assistant/assistant.prompt.ts`
- Test: `tools/tools.service.spec.ts`, `norme/norme-tools.spec.ts`, `assistant/assistant.service.spec.ts`, `mcp/mcp.integration.spec.ts`
- Docs: `CLAUDE.md`, `README.md`

- [ ] Test: toolset = Tinn + norme + `fonti_vigenti` (anche con Tinn giù); `fonti_vigenti` instradato a `FontiToolsService`; `norme_cerca` con `tipo: 'piano'` accettato; prompt contiene la regola delle premesse e cita `fonti_vigenti`; MCP elenca `fonti_vigenti` e lo esegue (ente non configurato → avviso).
- [ ] RED, implementazione, GREEN, suite intera, tsc e lint; commit `feat(backend): fonti_vigenti per assistente e MCP, norme_cerca tipo piano`.
