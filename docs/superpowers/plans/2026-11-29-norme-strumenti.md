# Strumenti norme per assistente e MCP (PR 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Strumenti `norme_cerca` e `norme_articolo` offerti al modello dell'assistente interno e ai client MCP, con le regole di citazione nel prompt.

**Architecture:** `NormeService` guadagna `article()` (documento cercato in modo tollerante, testo dell'articolo vigente dai chunk) e la ricerca segnala come ogni passaggio è stato trovato. `NormeToolsService` (modulo norme) traduce argomenti del modello ↔ servizio. Un nuovo `ToolsService` unisce strumenti Tinn e norme: assistente e MCP usano solo lui.

**Tech Stack:** NestJS 12, Vitest, `@modelcontextprotocol/server`.

**Spec:** `docs/superpowers/specs/2026-11-28-norme-regolamenti-design.md` (sezione «Strumenti»).

## Global Constraints

- `norme_cerca {domanda, data?, tipo?}` → fino a 8 passaggi con documento, estremi, articolo, vigenza, testo.
- `norme_articolo {documento, articolo, data?}` → testo completo dell'articolo vigente; `documento` = estremi o titolo (ricerca tollerante).
- Prompt di sistema (e istruzioni MCP): citare sempre estremi e articolo; per le leggi il testo Normattiva non è ufficiale (fa fede la GU); usare la versione vigente alla data dell'atto.
- Ogni errore di uno strumento è testo per il modello (`{"error": …}`), mai un'eccezione; risultati entro `MAX_CHARS_TO_MODEL` (15.000).
- Strumenti in sola lettura; nessuna bozza visibile (solo versioni pubblicate).
- Nel log solo chi e quale strumento, mai domande o risultati.

## Review Focus

- Modello che passa la data come «01/03/2025» o «1 marzo 2025», o l'articolo come «art. 12 bis», «12bis», «Articolo 12-bis»: convertiti o errore chiaro, mai 500.
- Documento ambiguo («regolamento» con più regolamenti) o assente: errore con i candidati, non il primo a caso.
- Ricerca senza risultati veri (solo vicinanza semantica): il modello deve poter capire che il passaggio non contiene le parole cercate.
- Articolo spezzato in più chunk: testo ricomposto per intero, nell'ordine.
- Strumenti norme disponibili anche con tinn-gateway giù (e viceversa).

---

### Task 1: Articolo vigente e corrispondenza della ricerca

**Files:**
- Create: `apps/backend/src/norme/lookup.ts`, `lookup.spec.ts`
- Modify: `apps/backend/src/norme/norme.service.ts`, `search.ts`, `norme.integration.spec.ts`, `packages/shared-types/src/index.ts`

**Interfaces:**
- Produces: `normalizeArticle(input: string): string | null` (`'art. 12 bis'`/`'12bis'`/`'Articolo 12-Bis'` → `'12-bis'`, `'unico'`, vuoto/non numero → null); `parseToolDate(input: string): string | null` (`'2025-03-01'`, `'01/03/2025'`, `'1/3/2025'` → `'2025-03-01'`; altro → null); `matchDocuments(query: string, docs: { id; title; reference }[]): { id; score }[]` (numeri della domanda tutti presenti in estremi/titolo, poi parole in comune; ordinati per punteggio). `NormeService.article(documento: string, articolo: string, date?: string): Promise<NormaArticle>` con `NormaArticle { documentId, title, reference, kind, source, validFrom, article, heading, text }`; errori `NotFoundException` con elenco dei candidati (max 5) se ambiguo o assente. `NormaSearchHit.matchedBy: ('parole' | 'significato')[]`.

- [ ] **Step 1: test** `lookup.spec.ts` con i casi delle Interfaces; `matchDocuments('d.lgs. 36/2023', …)` trova «D.Lgs. 31/03/2023, n. 36» e non «L. 07/08/1990, n. 241»; `'codice contratti'` trova il titolo «Codice dei contratti pubblici…»; `'regolamento'` con due regolamenti → due candidati a pari punteggio.
- [ ] **Step 2: test** integration: `article('Regolamento ricerca', 'art. 4')` → testo dell'art. 4; articolo lungo spezzato in più chunk → testo intero; `article(id, '1')` con uuid; data anteriore → 404; documento ambiguo → 404 con i titoli; ricerca: `matchedBy` contiene `'parole'` per un hit full-text e solo `'significato'` per il caso «compensi tecnici».
- [ ] **Step 3:** Run `vitest run norme`. Expected: FAIL.
- [ ] **Step 4:** Implementa. `article`: documenti con versione vigente alla data (`list` con l'utente di sola lettura), uuid → diretto, altrimenti `matchDocuments`; ambiguo = primi due a pari punteggio; testo = chunk della versione con `article = $n` in ordine di `ordinal`, uniti da riga vuota.
- [ ] **Step 5:** Run. Expected: PASS. Commit `feat(backend): articolo vigente e corrispondenza nella ricerca delle norme`.

### Task 2: Strumenti e cablaggio

**Files:**
- Create: `apps/backend/src/norme/norme-tools.service.ts`, `norme-tools.spec.ts`, `apps/backend/src/tools/tools.service.ts`, `tools.service.spec.ts`
- Modify: `apps/backend/src/norme/norme.module.ts`, `tools/tools.module.ts`, `assistant/assistant.service.ts`, `assistant/assistant.prompt.ts`, `assistant/assistant.service.spec.ts`, `mcp/mcp.service.ts`, `mcp/mcp.integration.spec.ts`, `CLAUDE.md`

**Interfaces:**
- Consumes: Task 1.
- Produces: `NORME_TOOLS: ToolDefinition[]` (`norme_cerca`, `norme_articolo`); `NormeToolsService.run(name, args): Promise<ToolOutcome>`; `ToolsService.toolset(): Promise<Toolset>` con `Toolset { tinnAvailable: boolean; tools: ToolDefinition[]; tinn: TinnToolset }` e `ToolsService.run(toolset, name, args): Promise<ToolOutcome>`; `systemPrompt(today, tinnAvailable)` con le regole sulle norme.

- [ ] **Step 1: test** `norme-tools.spec.ts` (NormeService finto): `norme_cerca` con `data: '01/03/2025'` chiama `search` con `2025-03-01`, `limit: 8`; risultato JSON con `documento`, `estremi`, `articolo`, `vigente_dal`, `testo`, `corrispondenza` e `avviso` sul testo Normattiva se c'è una legge; testo di un passaggio oltre 2.000 caratteri tagliato; `data: 'ieri'` → `{error}`; `norme_articolo` senza `articolo` → `{error}`; NotFound del servizio → `{error}` col messaggio; step con `rows` = risultati.
- [ ] **Step 2: test** `tools.service.spec.ts`: tinn giù → strumenti norme presenti e `tinnAvailable: false`; nome sconosciuto → `{error}`; `tinn_*` instradato a TinnToolsService, `norme_*` a NormeToolsService. Assistente: strumenti offerti `['tinn_info', 'tinn_storia_capitolo', 'norme_cerca', 'norme_articolo']`, prompt con «estremi e articolo». MCP: `tools/list` con i due strumenti norme, istruzioni con «Gazzetta Ufficiale».
- [ ] **Step 3:** Run `vitest run tools norme assistant mcp`. Expected: FAIL.
- [ ] **Step 4:** Implementa e sostituisci `TinnToolsService` con `ToolsService` in assistente e MCP (ToolsModule importa NormeModule).
- [ ] **Step 5:** Run suite completa, lint, tipi. Expected: PASS. Prova reale in sviluppo (assistente con modello locale se disponibile, altrimenti MCP `tools/call`). Commit `feat(backend): strumenti norme_cerca e norme_articolo per assistente e MCP`.
