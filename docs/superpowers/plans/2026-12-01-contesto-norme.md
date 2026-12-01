# Contesto delle norme per il modello — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quello che gli strumenti norme mandano al modello diventa piccolo, configurabile e limitato al corpo delle leggi; allegati, norme transitorie e testo intero solo su richiesta.

**Architecture:** Il gateway converte gli allegati dall'XML (oggi appiattiti in un'unica riga). `chunks.ts` classifica ogni passaggio (`scope`: corpo/allegato/transitorie/abrogato, `annex`). La ricerca filtra per scope e documenti, limita i risultati per legge e restituisce estratti. Un profilo di contesto (admin per l'assistente, per token MCP) dà i numeri a tutti gli strumenti norme.

**Tech Stack:** NestJS + TypeORM + Postgres/pgvector (backend), Python 3 + normattiva2md (gateway), React + Mantine (frontend), vitest/pytest/jest.

**Spec:** `docs/superpowers/specs/2026-12-01-catalogo-leggi-design.md` (sezioni 1, 2, 3; le sezioni 4–7 sono la PR 2).

## Global Constraints

- Solo testo vigente oggi; il parametro `data` resta per i regolamenti dell'ente.
- Ricerca predefinita: solo `corpo`; `abrogato` mai restituito; nessuna eccezione per legge.
- Preimpostazioni: piccolo = 4.000 caratteri, 4 risultati da 500; medio (predefinito) = 6.000, 5 da 700; grande = 15.000, 8 da 1.500. Limiti: risultati 1–10, estratto 200–1.500, risposta 2.000–15.000, per legge 1–10, solo significato 0–10. Per legge: piccolo 2, medio 2, grande 3. Solo significato: piccolo 1, medio 2, grande 3.
- `norme_indice` < 2.000 caratteri senza `sezione`; `norme_elenco` max 25 righe per pagina.
- `NORMATTIVA_NOTICE` in ogni risposta con testo da Normattiva.
- Log: chi e quale strumento, mai parametri o risultati.
- Codice, commenti e messaggi in italiano come il resto del repo; commit in stile normale.
- Fuori da questa PR: peso per legge (catalogo > scaricata dall'assistente) — serve l'origine, arriva con la PR 2.
  Soglia di somiglianza dei passaggi «solo significato»: qui solo il tetto `meaningOnly`; la soglia dipende dal
  modello di embedding e va tarata su dati reali (Ruling da registrare).

## Review Focus

1. Legge con allegati scaricata prima della PR (passaggi vecchi senza scope): dopo l'avvio deve risultare classificata senza perdere gli embedding dei passaggi invariati — test in Task 3.
2. Domanda che nomina «allegato II.14» o «disposizioni transitorie»: deve includere lo scope relativo senza `includi` — test in Task 5.
3. Articolo senza commi numerati e più lungo del budget: paginazione per `parte`, mai troncato in silenzio — test in Task 6.
4. Token MCP senza profilo, profilo admin mai salvato, profilo salvato con valori fuori limite: vale il predefinito o il valore riportato nei limiti, mai un errore 500 — test in Task 2 e Task 7.
5. Allegato con nome irregolare («Allegato I 13», «Allegato II.14-Allegato II.14 bis art. 2», «Allegato II.18-Tabella A»): etichetta normalizzata e nessun articolo inventato — test in Task 1.

---

### Task 1: Gateway — allegati convertiti dall'XML

**Files:**
- Modify: `services/normattiva-gateway/app/source.py`
- Create: `services/normattiva-gateway/tests/test_allegati.py`, `services/normattiva-gateway/tests/fixtures/allegati.xml` (AKN sintetico: corpo con 1 articolo, `<attachments>` con 5 `<attachment><doc name=…>`: indice, «Allegato I.1-art. 1», «Allegato I.1-art. 2 bis», «Allegato I 13», «Allegato II.14-Allegato II.14 bis art. 2», «Allegato II.18-Tabella A»; testi fittizi con righe separate da ` \n \n` dentro `<p>`)

**Interfaces:**
- Produces: `strip_attachments(xml: bytes) -> bytes`, `attachment_label(name: str) -> tuple[str | None, str | None, str | None]` (etichetta, articolo, altro), `render_attachments(xml: bytes) -> str`; Markdown: `## Allegato <etichetta>[ – <titolo dall'indice>]`, `#### Art. <n>` per gli articoli, `### <altro>` per tabelle/schede.

- [ ] **Step 1: Test** `test_attachment_label`: `('Allegato I.1-art. 3')→('I.1','3',None)`, `('Allegati - Allegato I.01 art. 1')→('I.01','1',None)`, `('Allegato II.14-Allegato II.14 bis art. 2')→('II.14-bis','2',None)`, `('Allegato I.11-art. 6 bis')→('I.11','6-bis',None)`, `('Allegato I 13')→('I.13',None,None)`, `('Allegato II.18-Tabella A')→('II.18',None,'Tabella A')`, `('Allegati - Indice allegati')→(None,None,None)`, `('Allegato I.1-art 4')→('I.1','4',None)`.
- [ ] **Step 2: Test** `test_render_attachments`: sulla fixture, `## Allegato I.1 – <titolo dell'indice>` compare una volta, seguito da `#### Art. 1` e `#### Art. 2-bis`; `## Allegato II.14-bis` con `#### Art. 2`; `## Allegato II.18` con `### Tabella A`; l'indice non compare; i paragrafi di un `<p>` restano separati da riga vuota.
- [ ] **Step 3: Test** `test_fetch_allegati_separati`: `convert_xml` su `strip_attachments(fixture)` non contiene «Allegato I.1»; `fetch` (con `_throttled` finto che restituisce la fixture) produce Markdown con il corpo e, in fondo, gli allegati di Step 2; nessuna riga `### Allegati`/`### Allegato` dalla libreria.
- [ ] **Step 4: Run** `sh .cache/gwtest.sh` — Expected: i 3 test nuovi FAIL (funzioni assenti).
- [ ] **Step 5: Implement.** `strip_attachments`: regex `<(\w+:)?attachments\b.*?</(\w+:)?attachments>` DOTALL rimossa dai byte. `attachment_label`: ultima occorrenza di `Allegato\s+([IVX]+)[.\s](\d+(?:\.\d+)?)(\s*(bis|ter|quater))?` → `R.N[-bis]`; poi `art\.?\s*(\d+)\s*(SUFFIXES)?` → articolo; altrimenti testo residuo dopo `-` (senza «art») → altro. `render_attachments`: `xml.etree.ElementTree` (namespace-agnostico: confronto su `tag.split('}')[-1]`), per ogni `attachment/doc` il nome, il testo dei `<p>` del `mainBody` (righe spezzate su `\n\s*\n`, spazi compressi); titoli dall'indice (coppie «Allegato X» / riga successiva); `## Allegato` emesso solo al cambio di etichetta. In `fetch`: `convert_xml` sul file senza allegati, poi `md = relevel(result.markdown) + render_attachments(xml)`.
- [ ] **Step 6: Run** `sh .cache/gwtest.sh` — Expected: tutti PASS (38 + nuovi).
- [ ] **Step 7: Verify su XML reale** già scaricato in `.cache/xml/dlgs36.xml`: script che stampa numero di `## Allegato` (atteso ≈ 50, nessuna etichetta `None`) e di `#### Art.` negli allegati (≈ 300).
- [ ] **Step 8: Commit** `feat(gateway): allegati convertiti dall'XML con etichetta e articoli`

### Task 2: Profilo di contesto (shared-types)

**Files:**
- Modify: `packages/shared-types/src/index.ts`, `packages/shared-types/src/index.spec.ts`

**Interfaces:**
- Produces: `type ContextPreset = 'piccolo' | 'medio' | 'grande' | 'personalizzato'`; `interface ContextProfile { preset: ContextPreset; maxChars: number; results: number; excerptChars: number; perDocument: number; meaningOnly: number }`; `CONTEXT_PRESETS: Record<Exclude<ContextPreset,'personalizzato'>, ContextProfile>`; `CONTEXT_LIMITS: Record<keyof Omit<ContextProfile,'preset'>, [number, number]>`; `DEFAULT_CONTEXT_PROFILE` (= medio); `normalizeContextProfile(v: unknown): ContextProfile` (preset noto → i suoi valori; personalizzato → valori interi riportati nei limiti, mancanti dal medio; qualsiasi altro input → medio; mai eccezioni).

- [ ] **Step 1: Test** in `index.spec.ts`: preset con i valori di Global Constraints; `normalizeContextProfile(null)` = medio; `{preset:'grande', results: 2}` = grande (i valori del preset vincono); `{preset:'personalizzato', results: 50, excerptChars: 10, maxChars: '9000'}` → results 10, excerptChars 200, maxChars 6000 (stringa ignorata → medio); `{preset:'xyz'}` = medio.
- [ ] **Step 2: Run** jest di shared-types — Expected: FAIL.
- [ ] **Step 3: Implement** in `index.ts`.
- [ ] **Step 4: Run** jest — PASS; build shared-types per backend e frontend (comandi del CLAUDE.md di AttiPA).
- [ ] **Step 5: Commit** `feat(shared-types): profilo di contesto per gli strumenti norme`

### Task 3: Passaggi classificati (scope, allegato) e riclassificazione all'avvio

**Files:**
- Modify: `apps/backend/src/norme/chunks.ts`, `chunks.spec.ts`, `entities/document-chunk.entity.ts`, `norme/norme.service.ts` (`insertChunks`, nuovo `reclassify`), `norme/norme.scheduler.ts` (`onModuleInit` chiama `reclassify` in background)
- Create: `apps/backend/src/database/migrations/1796208000000-ChunkScope.ts`

**Interfaces:**
- Produces: `Chunk` con `scope: ChunkScope` e `annex: string | null`; `type ChunkScope = 'corpo' | 'allegato' | 'transitorie' | 'abrogato'` (esportato da `chunks.ts`); colonne `document_chunks.scope varchar(16) NOT NULL DEFAULT 'corpo'`, `annex varchar(32) NULL`, indice `(version_id, scope)`; `app_settings` chiave `norme.chunker` = numero di versione del chunker (`CHUNKER_VERSION = 2`); `NormeService.reclassify(): Promise<{versions: number; replaced: number}>`.

Regole (in `chunks.ts`):
- Titolo `##` o `###` che inizia con «Allegato» → `annex` = etichetta (testo dopo «Allegato» fino a « – », vuoto → `''`), `part` = titolo, `section` = ''. Un `##` non-allegato azzera `annex` (`null`).
- `annex !== null` → `allegato`. Altrimenti il titolo più interno disponibile (rubrica dell'articolo, se no sezione, se no parte) che corrisponde a `/\b(disposizion[ei]|norm[ae])\s+(transitori|finali)|\babrogazion|\bnorme\s+abrogate/i` → `transitorie`.
- Testo del passaggio che, tolti i rimandi a note finali `\(\(\d+\)\)|\(\d+\)`, è tutto tra `((` e `))`, contiene «abrogat» e ha meno di 400 caratteri → `abrogato` (prevale su tutto).

- [ ] **Step 1: Test** in `chunks.spec.ts` con i testi reali visti sul DB: «((ARTICOLO ABROGATO DAL D.LGS. 23 DICEMBRE 2022, N. 201))» → abrogato; «((ARTICOLO ABROGATO DALLA L. 31 DICEMBRE 2012, N. 235)) ((63))» → abrogato; «1. Le fasi di gestione della spesa sono l'impegno…» con rubrica «Fasi della spesa» → corpo; rubrica «Norme transitorie» → transitorie; articolo senza rubrica sotto `## PARTE III DISPOSIZIONI TRANSITORIE, DI COORDINAMENTO E ABROGAZIONI` → transitorie; articolo con rubrica «Ricorsi» sotto `## LIBRO V … DISPOSIZIONI FINALI E TRANSITORIE PARTE I DEL CONTENZIOSO` → corpo; `## Allegato II.14-bis` + `#### Art. 2` → allegato, annex `II.14-bis`, article `2`, heading senza la parte precedente; `### Allegato` (TUEL, tabella) → allegato, annex `''`; `## Parte II` dopo un allegato → corpo, annex null.
- [ ] **Step 2: Test** integrazione `norme.integration.spec.ts` «riclassificazione all'avvio»: inserire a mano passaggi con scope `corpo` per un testo con allegato e un articolo abrogato, embedding valorizzati; `reclassify()` → scope corretti, embedding dei passaggi con testo identico conservati, `norme.chunker` = 2; seconda chiamata → `versions: 0`.
- [ ] **Step 3: Run** vitest su `chunks.spec.ts` e il test integrazione — Expected: FAIL.
- [ ] **Step 4: Implement** regole, migrazione (con `down`), `insertChunks` che scrive scope/annex. `reclassify`: se `norme.chunker` < `CHUNKER_VERSION`, per ogni versione pubblicata rifà i passaggi dal Markdown; se numero e (heading esclusi) testi coincidono, `UPDATE` di heading/article/scope/annex per ordinal; altrimenti sostituzione come oggi (embedding in coda). Una transazione per versione; alla fine salva la chiave.
- [ ] **Step 5: Run** vitest backend completo, `tsc --noEmit`, eslint — PASS.
- [ ] **Step 6: Commit** `feat(norme): passaggi classificati per scope e allegato`

### Task 4: Funzioni pure — estratto, commi, indice

**Files:**
- Create: `apps/backend/src/norme/excerpt.ts`, `excerpt.spec.ts`, `apps/backend/src/norme/outline.ts`, `outline.spec.ts`

**Interfaces:**
- Produces: `excerpt(text: string, query: string, max: number): { text: string; comma: string | null }` — finestra di al massimo `max` caratteri attorno alla prima parola della domanda trovata (parole ≥ 4 lettere, confronto senza maiuscole sulle prime 5 lettere), tagliata a confine di parola, «…» ai lati tagliati; nessuna parola trovata → inizio del testo; `comma` = numero dell'ultimo paragrafo `^(\d+(?:-[a-z]+)?)\.\s` che inizia prima della finestra (o in essa).
- `splitCommi(text: string): { comma: string; text: string }[]` — paragrafi per comma numerato; testo prima del comma 1 → `comma: ''`; nessun comma numerato → un solo elemento.
- `pages(text: string, max: number): string[]` — pezzi ≤ max a confine di paragrafo (paragrafo più lungo tagliato a frase).
- `outline(markdown: string): OutlineNode[]` con `interface OutlineNode { level: 2 | 3 | 4; title: string; annex: string | null; children: OutlineNode[] }` dai titoli `##`/`###`/`####`.
- `renderOutline(nodes: OutlineNode[], section: string | undefined, max: number): string` — senza `section`: titoli `##` del corpo e righe «Allegato X – titolo» (un allegato per riga, senza articoli) con conteggio articoli; con `section` (testo contenuto nel titolo, senza maiuscole, o etichetta di allegato): i figli di quel nodo fino al livello articolo; tagliato a `max` con «… e altri N».

- [ ] **Step 1: Test** `excerpt`: testo di 3 commi, domanda «impegno di spesa» → finestra contiene «impegno», `comma` = numero del comma che contiene la parola; `max` rispettato; parola assente → inizio del testo e `comma` del primo paragrafo o null. `splitCommi` su «1. a\n\n2. b\n\n2-bis. c» → 3 elementi `1`,`2`,`2-bis`. `pages` con max piccolo → nessun pezzo oltre max, concatenazione = testo. `outline`/`renderOutline` su un Markdown con 2 parti, 3 articoli e 2 allegati: senza sezione < 2.000 caratteri, contiene «Allegato II.14» e non i suoi articoli; con `section: 'II.14'` contiene «Art. 2».
- [ ] **Step 2: Run** vitest sui due spec — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(norme): estratti, commi e indice delle norme`

### Task 5: Ricerca — scope, documenti, limiti per legge, esclusi

**Files:**
- Modify: `apps/backend/src/norme/norme.service.ts` (`search`), `packages/shared-types/src/index.ts` (`NormaSearchHit` + `scope`, `annex`; nuovo `NormaSearchResult`), `apps/backend/src/norme/norme.controller.ts` (endpoint di prova: restituisce `hits` come oggi), `norme.integration.spec.ts`

**Interfaces:**
- Consumes: `ChunkScope` (Task 3).
- Produces: `search(q, opts: { date?; kind?; limit?; scopes?: ChunkScope[]; documents?: string[]; perDocument?: number; meaningOnly?: number }): Promise<NormaSearchResult>`; `interface NormaSearchResult { hits: NormaSearchHit[]; excluded: { allegato: number; transitorie: number }; alsoIn: { documentId: string; title: string; reference: string; count: number }[] }`. Default `scopes = ['corpo']` più `allegato` se la domanda contiene `/\ballegat[oi]\b/i`, più `transitorie` se contiene `/transitori|abrogazion/i`; `abrogato` sempre escluso anche se richiesto. Ordine: RRF sui candidati già filtrati, poi max `perDocument` per documento, max `meaningOnly` passaggi senza «parole», fino a `limit`. `alsoIn`: documenti dei candidati RRF rimasti fuori per il limite per documento o per `limit`, con quanti. `excluded`: conteggio full-text sugli scope non inclusi (no `abrogato`).

- [ ] **Step 1: Test** integrazione (fixture Markdown con corpo, `## Allegato II.14` con articolo che contiene la parola cercata, articolo «Norme transitorie», articolo abrogato, e una seconda legge con 4 passaggi sulla stessa parola): default → nessun hit allegato/transitorie/abrogato, `excluded.allegato ≥ 1`; `scopes: ['corpo','allegato']` → hit allegato con `annex: 'II.14'`; domanda «allegato II.14 …» → hit allegato senza `scopes`; `perDocument: 2` → max 2 hit per legge e `alsoIn` con la legge tagliata; `documents: [idA]` → solo legge A; passaggio abrogato mai restituito anche con `scopes: ['abrogato']`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** (filtri nella `WHERE` di entrambe le query candidati; conteggio esclusi con una query `count(*) … GROUP BY scope`).
- [ ] **Step 4: Run** vitest completo, tsc, eslint — PASS (adeguare i test esistenti alla nuova forma `{ hits }`).
- [ ] **Step 5: Commit** `feat(norme): ricerca limitata al corpo con limiti per legge`

### Task 6: Articolo per allegato e comma, indice ed elenco

**Files:**
- Modify: `apps/backend/src/norme/norme.service.ts` (`article`, nuovi `outlineOf`, `listForModel`), `norme.integration.spec.ts`, shared-types (`NormaArticle` + `annex`)

**Interfaces:**
- Consumes: `outline`, `OutlineNode` (Task 4).
- Produces: `article(documento, articolo, date?, annex?: string | null)` — cerca `article = $art AND annex IS NOT DISTINCT FROM $annex` (`annex` assente = corpo); nessun risultato nel corpo ma presente in allegati → `NotFoundException` che elenca gli allegati con quell'articolo («usa allegato»). `resolveDocument(documento, date)` estratto dalla logica attuale di `article` e riusato. `outlineOf(documento, date?): Promise<{ doc: SummaryRow; nodes: OutlineNode[] }>` dal Markdown della versione vigente. `listDocuments(opts: { testo?: string; tipo?: DocumentKind; pagina: number }): Promise<{ rows: { id; reference; title; kind }[]; total: number }>` — 25 per pagina, ordine per tipo e titolo, `testo` su titolo/estremi.

- [ ] **Step 1: Test** integrazione: `article('Legge di prova', '2', undefined, 'II.14')` → testo dell'allegato; `article(…, '2')` → corpo; articolo solo in allegato chiesto senza `annex` → errore che contiene «II.14»; `outlineOf` → nodi con l'allegato; `listDocuments({pagina:1})` con 30 documenti → 25 righe, `total` 30; `testo` filtra.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** vitest completo, tsc, eslint — PASS.
- [ ] **Step 5: Commit** `feat(norme): articoli degli allegati, indice ed elenco dei documenti`

### Task 7: Strumenti norme con profilo; profilo admin e per token

**Files:**
- Modify: `apps/backend/src/norme/norme-tools.ts`, `norme-tools.service.ts`, `norme-tools.spec.ts`, `tools/tools.service.ts`, `assistant/assistant.service.ts`, `assistant/assistant.prompt.ts`, `mcp/mcp.service.ts`, `tokens/tokens.service.ts`, `tokens/tokens.controller.ts` (+ DTO), `entities/api-token.entity.ts`, migrazione `1796208000001-TokenContext.ts` (`api_tokens.context_profile jsonb NULL`), `mcp/mcp.integration.spec.ts`
- Create: `apps/backend/src/assistant/assistant-settings.service.ts`, `assistant-settings.controller.ts` (`GET/PUT /api/assistente/impostazioni`, PUT solo admin)

**Interfaces:**
- Consumes: `ContextProfile`, `normalizeContextProfile` (Task 2); `search`/`article`/`outlineOf`/`listDocuments` (Task 5–6); `excerpt`, `splitCommi`, `pages`, `renderOutline` (Task 4).
- Produces: `ToolsService.run(toolset, name, args, ctx: { profile: ContextProfile })`; `NormeToolsService.run(name, args, profile)`; `AssistantSettingsService.profile(): Promise<ContextProfile>` (chiave `assistente.contesto`, assente → predefinito) e `save(v, user)`; `TokenPrincipal.contextProfile: ContextProfile | null`; `POST /api/tokens` accetta `contextProfile?`; `PATCH /api/tokens/:id { contextProfile: ContextProfile | null }` (solo i propri token). MCP: profilo del token, se null quello admin.
- Strumenti:
  - `norme_cerca {domanda, data?, tipo?, leggi?: string[] (id o estremi, max 10), includi?: ('allegati'|'transitorie')[]}` → `profile.results` risultati con `excerpt(…, profile.excerptChars)`, campi `documento, estremi, articolo, comma, allegato?, rubrica, corrispondenza, estratto`; `nota` con «trovato anche in: …» e «N passaggi pertinenti in allegati/transitorie: usa includi»; risposta ≤ `profile.maxChars`. `leggi` risolte con `resolveDocument`; una non risolta → errore che la nomina.
  - `norme_articolo {documento, articolo, allegato?, comma?, parte?, data?}` → articolo intero se ≤ budget; con `comma` quel comma; troppo lungo e ≥ 2 commi senza `comma`/`parte` → elenco commi con prima riga (≤ 100 caratteri) e nota «usa comma o parte»; altrimenti `pages(…)[parte-1]` con «parte X di N». Budget = `profile.maxChars − 800` (metadati).
  - `norme_indice {documento, sezione?}` → `renderOutline(nodes, sezione, sezione ? profile.maxChars : min(2000, profile.maxChars))`.
  - `norme_elenco {testo?, tipo?, pagina?}` → righe «id | estremi | titolo (≤ 80)», `pagina`, `totale`, nota «N altri: restringi o pagina successiva».
- Prompt assistente e `MCP_INSTRUCTIONS`: una riga sul flusso — cerca (estratti), poi `norme_articolo` per il testo, `norme_indice` per vedere gli allegati, `includi` solo se servono.

- [ ] **Step 1: Test** `norme-tools.spec.ts` (servizio finto): con profilo piccolo `norme_cerca` restituisce ≤ 4 risultati e ≤ 4.000 caratteri; con grande ≤ 8 e ≤ 15.000; la nota contiene «trovato anche in» e «includi» quando `alsoIn`/`excluded` non vuoti; `norme_articolo` su articolo di 9.000 caratteri con 6 commi e profilo medio → elenco commi, con `comma: '3'` → solo il comma 3, articolo senza commi con `parte: 2` → «parte 2 di N»; `norme_indice` senza sezione < 2.000 caratteri; `norme_elenco` max 25 righe; `includi: ['xyz']` → errore leggibile.
- [ ] **Step 2: Test** integrazione: `PUT /api/assistente/impostazioni` da operatore non admin → 403; admin salva `{preset:'personalizzato', results: 50}` → GET restituisce results 10; MCP con token senza profilo usa il profilo admin (risultati di `norme_cerca` ≤ quelli del profilo), con `PATCH` del token a piccolo → ≤ 4; `PATCH` di un token di un altro utente → 404.
- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** vitest completo, tsc, eslint — PASS.
- [ ] **Step 6: Commit** `feat(assistente): profilo di contesto per assistente e token MCP`

### Task 8: Frontend — impostazioni assistente e profilo dei token

**Files:**
- Create: `apps/frontend-admin/src/pages/ImpostazioniAssistente.tsx`, `apps/frontend-admin/src/ContextProfileField.tsx` (+ test)
- Modify: `App.tsx` (rotta `impostazioni-assistente`, voce di menu solo admin), `McpTokens.tsx` (campo profilo in creazione, azione «Profilo» per token), `api.ts`, `pages/Norme.tsx` (ricerca di prova: badge `allegato`/`transitorie`, riga «esclusi»)

**Interfaces:**
- Consumes: `ContextProfile`, `CONTEXT_PRESETS`, `CONTEXT_LIMITS` (Task 2); endpoint di Task 7.
- Produces: `<ContextProfileField value onChange />` — `Select` del preset con una riga di spiegazione per ciascuno (piccolo: modelli locali ~8k token; medio: ~32k; grande: ≥ 128k) e, con «personalizzato», cinque `NumberInput` con min/max da `CONTEXT_LIMITS`.

- [ ] **Step 1: Test** vitest del componente: scelta «personalizzato» mostra 5 campi con i limiti; scelta «piccolo» li nasconde e chiama `onChange` con i valori del preset.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** `tsc -b`, `tsc -p tsconfig.test.json --noEmit`, eslint, vitest, `vite build --outDir /tmp/dist` — PASS.
- [ ] **Step 5: Verify nel browser** (`http://localhost:3000`): admin salva «piccolo»; pagina Token: crea token con «grande», poi cambia in «medio».
- [ ] **Step 6: Commit** `feat(frontend): impostazioni del contesto per assistente e token`

### Task 9: Verifica reale e documentazione

**Files:**
- Modify: `CLAUDE.md` di AttiPA (sezioni normattiva-gateway e Norme: allegati, scope, profilo, strumenti)

- [ ] **Step 1:** `docker compose restart backend normattiva-gateway`; nella pagina Norme «Aggiorna da Normattiva» → D.Lgs. 36 riscaricato (sha cambiato); verifica SQL: passaggi per scope (allegato ≈ metà, abrogato TUEL ≥ 10), nessun passaggio allegato con heading «PARTE III».
- [ ] **Step 2:** ricerca di prova «affidamento diretto sotto soglia»: nessun risultato da allegati, riga «esclusi» presente; «allegato II.14 direttore dell'esecuzione» → risultati dall'allegato II.14.
- [ ] **Step 3:** aggiornare `CLAUDE.md`; commit `docs: contesto delle norme e allegati`.
