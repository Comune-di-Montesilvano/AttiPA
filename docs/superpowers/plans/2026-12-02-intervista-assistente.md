# Intervista, conversazioni salvate e modelli RTF — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** La pagina Assistente diventa una pratica salvata: intervista a passi, più documenti per conversazione (modelli RTF/DOCX/PDF caricati o bozze nuove) che il modello legge e modifica a paragrafi, scaricabili in RTF.

**Architecture:** docgen (Python) ottiene un lettore/scrittore RTF che divide il corpo in paragrafi con intervalli di byte e riscrive solo i paragrafi toccati. Il backend salva conversazioni, messaggi e documenti in Postgres, offre al modello gli strumenti `documento_*` solo nell'assistente interno (non in MCP) e ricostruisce il file corrente rigiocando il registro delle modifiche sull'originale. Il frontend sostituisce la chat senza stato con elenco, intervista e barra dei documenti.

**Tech Stack:** Python 3 stdlib (lettore RTF), FastAPI, pandoc/LibreOffice (già in docgen); NestJS + TypeORM + Postgres; React 19 + Mantine; vitest, pytest.

**Spec:** `docs/superpowers/specs/2026-12-02-intervista-assistente-design.md`

## Global Constraints

- Dati personali: mai in repo, test, log, commit. Test solo con RTF/DOCX/PDF fittizi scritti nei test. Log: username, id conversazione, nomi degli strumenti; mai testi, nomi di file, contenuti.
- Conversazioni, messaggi, documenti visibili solo al proprietario (`username` del JWT): altrimenti **404**, anche per l'admin.
- Strumenti `documento_*` solo nell'assistente interno: `ToolsService.toolset()` (condiviso con MCP) non cambia.
- Upload entro 20 MB (limite docgen); formati del documento: `.rtf`, `.docx`, `.pdf`.
- Risposte degli strumenti `documento_*` entro `profile.maxChars`.
- Cifre, estremi, citazioni: regole del system prompt esistente invariate.
- Byte del file RTF fuori dai paragrafi modificati identici all'originale.
- Italiano nei testi visibili; codice, commit e PR in inglese come nel repo.
- Comandi di test: backend `sh .cache/betest.sh` + `docker compose exec -T backend sh -c 'cd /app/apps/backend && pnpm exec tsc -p tsconfig.spec.json --noEmit'`; frontend `sh .cache/fetest.sh`; docgen `sh .cache/dgtest.sh` (creato nel Task 1).

## Review Focus

1. Testo con lettere fuori cp1252 (€ è in cp1252, «“” – … ≥» e lettere greche no) e RTF con `\uN` e `\uc0`/`\uc2`: lettura e riscrittura senza caratteri persi o doppi.
2. Paragrafo dentro un gruppo che ne attraversa più d'uno (`{\b TITOLO\par sottotitolo}`): sola lettura, la modifica è rifiutata con messaggio chiaro, il file non si rompe.
3. Operatore B che chiede conversazione, documento, RTF o approvazione di A, per id indovinato: 404 su ogni rotta.
4. Due messaggi inviati insieme sulla stessa conversazione (doppio clic, due schede): il secondo riceve 409, il registro non si mescola.
5. Il modello prova a modificare un documento in revisione non approvata o in parere: rifiutato dal backend anche se il prompt non lo ferma; l'approvazione vale un solo giro.

---

### Task 1: docgen — lettore RTF a paragrafi

**Files:**
- Create: `services/docgen/app/rtf.py`, `services/docgen/tests/test_rtf_read.py`, `.cache/dgtest.sh` (non versionato)

**Interfaces:**
- Produces:
  ```python
  @dataclass
  class Paragraph:
      n: int            # 1, 2, … in ordine di corpo
      text: str         # testo con segnaposto ⟦k: risultato⟧ / ⟦k: immagine⟧ / ⟦k: oggetto⟧
      start: int        # byte iniziale (incluso) nel file
      end: int          # byte finale (escluso), comprende il terminatore \par o \cell
      editable: bool    # False se il paragrafo non è bilanciato rispetto ai gruppi
      cell: bool        # termina con \cell
      protected: dict[int, tuple[int, int]]  # k → intervallo di byte dell'oggetto protetto
  def parse(data: bytes) -> list[Paragraph]
  class RtfError(ValueError)  # file non RTF o non leggibile
  ```

- [ ] **Step 1: Script di test docgen** — `.cache/dgtest.sh` sul modello di `.cache/gwtest.sh` con `services/docgen` e il comando di CLAUDE.md riga 159 (`attipa/docgen:dev`, `requirements-dev.txt`, `python -m pytest tests -q`).

- [ ] **Step 2: Test che falliscono** in `test_rtf_read.py`, RTF scritti a mano nel test:
  ```python
  def test_paragrafi_semplici():
      ps = parse(rb'{\rtf1\ansi\ansicpg1252{\fonttbl{\f0 Arial;}}\pard\f0\fs24 IL DIRIGENTE\par Premesso che\par}')
      assert [p.text for p in ps] == ['IL DIRIGENTE', 'Premesso che']
      assert all(p.editable for p in ps)
  def test_codifiche():  # \'e0, 舠?, \uc0蠅 , \uc2\u947 xx
      assert parse(rb"{\rtf1\ansi \'e0 舠?x舡? \uc0蠅 1\par}")[0].text == 'à “x” ≥1'
  def test_destinazioni_saltate():  # fonttbl, colortbl, stylesheet, info, {\*\...}, header/footer/headerl/headerr/headerf/footerl/footerr/footerf, footnote
      assert [p.text for p in parse(HEADER_FOOTER)] == ['Corpo']
  def test_campo_protetto():
      p = parse(rb'{\rtf1\ansi Det. n. {\field{\*\fldinst MERGEFIELD NUM}{\fldrslt 123/2026}} del\par}')[0]
      assert p.text == 'Det. n. ⟦1: 123/2026⟧ del' and 1 in p.protected
  def test_immagine_protetta():  # {\pict ...} e {\*\shppict ...} → ⟦k: immagine⟧ ; {\object ...} → ⟦k: oggetto⟧
  def test_celle():  # \trowd ... A\cell B\cell\row → due paragrafi con cell=True
  def test_gruppo_su_piu_paragrafi_sola_lettura():
      ps = parse(rb'{\rtf1\ansi {\b TITOLO\par sotto}\par fine\par}')
      assert [p.editable for p in ps] == [False, False, True]
  def test_non_rtf(): with pytest.raises(RtfError): parse(b'%PDF-1.4')
  def test_intervalli_coprono_il_testo():  # data[p.start:p.end] termina con b'\\par' o b'\\cell'
  ```
  Numerazione dei segnaposto `k`: progressiva nel documento (1, 2, …), stabile tra due `parse` dello stesso file.

- [ ] **Step 3: Verifica RED** — `sh .cache/dgtest.sh` → FAIL, `ModuleNotFoundError: app.rtf`.

- [ ] **Step 4: Implementa `parse`** — tokenizzatore a byte (gruppi `{`/`}`, control word `\parola[-]N` con lo spazio delimitatore, control symbol `\'xx`, `\~`, `\-`, `\_`, testo); codepage da `\ansicpg` (default 1252); `\ucN` con salto dei caratteri di ripiego (anche `\'xx` contati come uno); destinazioni saltate come nei test; paragrafo che termina a `\par` o `\cell` (`\row`, `\sect`, `\page` non creano paragrafi vuoti); paragrafi vuoti (solo spazi) inclusi con testo `''` — servono per inserire; `editable` = profondità dei gruppi a fine paragrafo uguale a quella d'inizio e mai sotto di essa.

- [ ] **Step 5: Verifica GREEN** — `sh .cache/dgtest.sh` → tutti PASS.

- [ ] **Step 6: Commit** — `feat(docgen): RTF reader splitting the body into paragraphs`.

### Task 2: docgen — modifica dell'RTF

**Files:**
- Modify: `services/docgen/app/rtf.py`
- Test: `services/docgen/tests/test_rtf_edit.py`

**Interfaces:**
- Consumes: `parse`, `Paragraph`, `RtfError` (Task 1).
- Produces:
  ```python
  @dataclass
  class Edit:
      op: Literal['sostituisci', 'inserisci_dopo', 'elimina']
      n: int          # paragrafo nello stato corrente (inserisci_dopo: 0 = in testa al corpo)
      text: str = ''
  class EditError(ValueError)  # messaggio in italiano per il modello
  def apply(data: bytes, edits: list[Edit]) -> bytes  # in sequenza, ogni n riferito allo stato dopo le precedenti
  ```

- [ ] **Step 1: Test che falliscono:**
  ```python
  def test_sostituisci_conserva_il_resto():
      out = apply(DOC, [Edit('sostituisci', 2, 'Visto il bilancio')])
      ps = parse(out)
      assert ps[1].text == 'Visto il bilancio'
      p_old = parse(DOC)[1]
      assert out[:p_old.start] == DOC[:p_old.start] and out.endswith(DOC[p_old.end:])
  def test_formato_del_primo_tratto():  # paragrafo "\pard\qj{\f1\fs22 testo}\par": il nuovo testo esce con \f1\fs22 e il paragrafo tiene \pard\qj
  def test_grassetto_corsivo_sottolineato():  # '**A** *b* __c__' → \b A\b0, \i b\i0, \ul c\ulnone ; parse(out) testo 'A b c'
  def test_caratteri_speciali():  # 'à € “x” ≥ {} \\' → parse(out) identico; ≥ scritto 蠅?
  def test_a_capo():  # 'riga1\nriga2' → \line ; parse(out).text == 'riga1\nriga2'
  def test_inserisci_dopo_copia_proprieta():  # nuovo paragrafo dopo n con le proprietà di n ; inserisci_dopo(0) in testa
  def test_elimina():  # paragrafo sparisce ; in una cella il testo diventa vuoto e \cell resta
  def test_campo_mantenuto():
      out = apply(FIELD_DOC, [Edit('sostituisci', 1, 'Determinazione n. ⟦1⟧ del 2 dicembre')])
      assert b'MERGEFIELD NUM' in out and parse(out)[0].text == 'Determinazione n. ⟦1: 123/2026⟧ del 2 dicembre'
  def test_campo_tolto_rifiutato():
      with pytest.raises(EditError, match='⟦1⟧'): apply(FIELD_DOC, [Edit('sostituisci', 1, 'Determinazione')])
  def test_segnaposto_inventato_rifiutato():  # '⟦7⟧' in sostituisci o in inserisci_dopo → EditError
  def test_sola_lettura_rifiutato():  # paragrafo editable=False → EditError('il paragrafo 1 non si può modificare (formattazione su più paragrafi)')
  def test_numero_inesistente():  # n=99 → EditError('paragrafo 99 inesistente: il documento ne ha N')
  def test_sequenza():  # [inserisci_dopo(1,'A'), sostituisci(2,'B')] → il 2 è il paragrafo appena inserito
  def test_proprieta_byte_identici():
      # 50 sequenze casuali (random.Random(seed)) di 1–5 edit su DOC_GRANDE (tabella, campo, intestazione, gruppi):
      # i byte prima del primo paragrafo toccato e dopo l'ultimo sono identici; parse(out) non solleva.
  ```

- [ ] **Step 2: Verifica RED** — `sh .cache/dgtest.sh` → FAIL `ImportError: Edit`.

- [ ] **Step 3: Implementa `apply`** — nuovo paragrafo = control word di paragrafo iniziali dell'originale (fino al primo testo, fuori da gruppi aperti dopo) + `{` + control word di carattere in vigore al primo testo + testo con escape + `}` + terminatore originale (`\par`/`\cell`); segnaposto `⟦k⟧` o `⟦k: …⟧` rimpiazzati dai byte originali dell'oggetto `k` (ognuno al più una volta, tutti quelli del paragrafo obbligatori); escape: `\\`, `\{`, `\}`, ASCII stampabile così com'è, cp1252 → `\'xx`, il resto `\uN?` (N con segno a 16 bit), `\n` → `\line `; markup solo `**…**`, `*…*`, `__…__` non annidati.

- [ ] **Step 4: Verifica GREEN** — `sh .cache/dgtest.sh` → tutti PASS.

- [ ] **Step 5: Commit** — `feat(docgen): paragraph edits on RTF keeping untouched bytes`.

### Task 3: docgen — rotte RTF e client del backend

**Files:**
- Modify: `services/docgen/app/main.py`, `services/docgen/tests/test_api.py`, `apps/backend/src/norme/docgen.client.ts`, `apps/backend/src/norme/clients.spec.ts`

**Interfaces:**
- Consumes: `parse`, `apply`, `Edit`, `EditError`, `RtfError`.
- Produces (docgen):
  - `POST /rtf/paragrafi` (file `.rtf`) → `{paragrafi: [{n, testo, modificabile}]}`; RTF non leggibile → 422.
  - `POST /rtf/applica` (multipart: file `.rtf`, campo `modifiche` = JSON `[{op, n, testo}]`) → `{rtf: base64, paragrafi: [...]}`; `EditError` → 422 con `detail` = messaggio; più di 500 modifiche → 400.
  - `POST /rtf/da-markdown` (JSON `{markdown}`, max 2 MB) → `application/rtf` (pandoc `--from gfm --to rtf --standalone`, `--sandbox`, `+RTS -M512m`).
  - `/convert?target=rtf` ammesso (DOCX/ODT/DOC → RTF con LibreOffice); `OUTPUTS['rtf'] = 'application/rtf'`.
- Produces (backend, `DocgenClient`):
  ```ts
  rtfParagraphs(rtf: Buffer): Promise<RtfParagraph[]>
  rtfApply(rtf: Buffer, edits: RtfEdit[]): Promise<{ rtf: Buffer; paragraphs: RtfParagraph[] }>
  markdownToRtf(markdown: string): Promise<Buffer>
  convertToRtf(file: { name: string; data: Buffer }): Promise<Buffer>
  // in shared-types: RtfParagraph { n: number; testo: string; modificabile: boolean }
  //                  RtfEdit { op: 'sostituisci' | 'inserisci_dopo' | 'elimina'; n: number; testo?: string }
  ```
  422 di docgen → `UnprocessableEntityException(detail)` (già così in `toHttpError`); le risposte binarie con un helper accanto a `callService` (stessa gestione errori, corpo `Buffer`).

- [ ] **Step 1: Test docgen che falliscono** (`test_api.py`): paragrafi di un RTF; applica con campo tolto → 422 e `detail` contiene `⟦1⟧`; applica ok → base64 che `parse` legge; da-markdown `'# Titolo\n\nTesto **forte**'` → inizia con `{\rtf1` e `parse` dà `['Titolo', 'Testo forte']`; convert DOCX→rtf (DOCX fittizio generato con pandoc nel test) → `{\rtf1`; target sconosciuto ancora 400.
- [ ] **Step 2: RED** — `sh .cache/dgtest.sh` → FAIL 404 sulle rotte nuove.
- [ ] **Step 3: Implementa le rotte** (conversioni in `run_in_threadpool`, nomi file fissi come le rotte esistenti).
- [ ] **Step 4: GREEN docgen.**
- [ ] **Step 5: Test backend che falliscono** in `clients.spec.ts` (server HTTP finto come i test esistenti): `rtfApply` decodifica il base64 in `Buffer`; 422 → `UnprocessableEntityException` con il `detail`; `markdownToRtf` restituisce i byte; docgen giù → `ServiceUnavailableException('docgen non raggiungibile')`.
- [ ] **Step 6: RED → implementa → GREEN** — `sh .cache/betest.sh`.
- [ ] **Step 7: Commit** — `feat(docgen): RTF paragraph routes, Markdown and DOCX to RTF`.

### Task 4: schema, tipi condivisi, impostazioni

**Files:**
- Create: `apps/backend/src/database/migrations/1796380800000-Conversazioni.ts`, `apps/backend/src/entities/conversation.entity.ts`, `conversation-message.entity.ts`, `conversation-document.entity.ts`
- Modify: `apps/backend/src/database/schema.list.ts`, `packages/shared-types/src/index.ts`, `apps/backend/src/tools/context-settings.service.ts`, test esistenti del profilo (`packages/shared-types` / `context-format.spec.ts`)

**Interfaces:**
- Produces (tabelle; tutte `ON DELETE CASCADE` verso `conversations`):
  - `conversations`: `id uuid PK`, `proprietario varchar(100)`, `titolo varchar(200)`, `intervista jsonb` (`{azione, documenti: [{tipo, tipoLibero?}]}`), `fissata boolean default false`, `riassunto text null`, `riassunto_fino_a int default 0` (ordine dell'ultimo messaggio riassunto), `in_corso_dal timestamptz null` (lucchetto di un invio), `creata`, `ultima_attivita timestamptz`; indice `(proprietario, ultima_attivita)`.
  - `conversation_messages`: `id uuid`, `conversazione uuid FK`, `ordine int`, `ruolo varchar(16)`, `contenuto text`, `steps jsonb null`, `modifiche jsonb null`, `creato`; unico `(conversazione, ordine)`.
  - `conversation_documents`: `id uuid`, `conversazione uuid FK`, `numero smallint` (unico per conversazione, mai riusato), `tipo varchar(32)`, `tipo_libero varchar(80) null`, `azione varchar(16)`, `formato varchar(8)` (`rtf` | `markdown`), `nome_file varchar(200) null`, `originale bytea null`, `corrente bytea null` (RTF), `markdown text null`, `registro jsonb default '[]'`, `paragrafi jsonb` (cache), `revisione_approvata boolean default false`, `creato`, `aggiornato`.
- Produces (shared-types):
  ```ts
  type AttivitaAtto = 'scrivere' | 'revisionare' | 'parere';
  type TipoAtto = 'determina' | 'delibera' | 'ordinanza' | 'regolamento' | 'bando' | 'capitolato' | 'altro';
  interface IntervistaDocumento { tipo: TipoAtto; tipoLibero?: string }
  interface Intervista { azione: AttivitaAtto; documenti: IntervistaDocumento[] }
  interface ConversationSummary { id: string; titolo: string; fissata: boolean; ultimaAttivita: string }
  interface ConversationDocumentInfo { numero: number; tipo: TipoAtto; tipoLibero: string | null; azione: AttivitaAtto;
    formato: 'rtf' | 'markdown'; nomeFile: string | null; paragrafi: number; modifiche: number; revisioneApprovata: boolean }
  interface DocumentChange { documento: number; op: RtfEdit['op']; n: number; prima: string; dopo: string }
  interface ConversationMessage { id: string; ruolo: 'user' | 'assistant'; contenuto: string; steps: AssistantStep[]; modifiche: DocumentChange[]; creato: string }
  interface ConversationDetail extends ConversationSummary { intervista: Intervista; messaggi: ConversationMessage[]; documenti: ConversationDocumentInfo[] }
  interface RetentionSettings { mesi: number }  // limiti [1, 36], default 6
  // ContextProfile: nuovo campo historyChars — caratteri di conversazione inviati al modello
  // CONTEXT_PRESETS: piccolo 8000, medio 24000, grande 100000 ; CONTEXT_LIMITS.historyChars = [4000, 400000]
  ```
- `RETENTION_KEY = 'assistente.conservazione'` in `context-settings.service.ts` con `retention(): Promise<RetentionSettings>` e `saveRetention(v, user)`.

- [ ] **Step 1: Test che falliscono** — `normalizeContextProfile({preset:'personalizzato', historyChars: 999999})` → `400000`; profilo salvato prima di questa PR (senza campo) → `historyChars` del default medio (24000); preset → valori sopra; `normalizeRetention(undefined)` → `{mesi: 6}`, `{mesi: 0}` → 1, `{mesi: 99}` → 36. Il test di drift schema/entità (`migrations.integration.spec.ts`) copre la migration.
- [ ] **Step 2: RED** — `sh .cache/betest.sh`.
- [ ] **Step 3: Implementa** migration (`down` che toglie le tre tabelle), entità, `schema.list.ts`, tipi, `normalizeRetention`, metodi di retention.
- [ ] **Step 4: GREEN** — backend + `tsc -p tsconfig.spec.json`; frontend `sh .cache/fetest.sh` (il campo nuovo compare da solo in `CONTEXT_FIELDS`: aggiorna l'etichetta `historyChars: 'Caratteri di conversazione'` e il suo test).
- [ ] **Step 5: Commit** — `feat(assistant): schema for saved conversations and documents`.

### Task 5: conversazioni — servizio, rotte, conservazione

**Files:**
- Create: `apps/backend/src/assistant/conversations.service.ts`, `conversations.controller.ts`, `conversations.scheduler.ts`, `dto/conversation.dto.ts`, `conversations.integration.spec.ts`
- Modify: `assistant.module.ts`, `assistant-settings.controller.ts`, `auth/route-security.inventory.spec.ts`

**Interfaces:**
- Consumes: entità e tipi del Task 4.
- Produces:
  ```ts
  class ConversationsService {
    list(owner: string): Promise<ConversationSummary[]>          // fissate prima, poi ultima attività decrescente
    create(owner: string, intervista: Intervista): Promise<ConversationDetail>
    get(owner: string, id: string): Promise<ConversationDetail>  // NotFoundException se non sua
    entity(owner: string, id: string): Promise<Conversation>     // per gli altri servizi, stesso 404
    update(owner: string, id: string, p: { titolo?: string; fissata?: boolean }): Promise<ConversationSummary>
    remove(owner: string, id: string): Promise<void>
    touch(id: string): Promise<void>                              // ultima_attivita = now()
    purge(now?: Date): Promise<number>                            // non fissate oltre i mesi di conservazione
  }
  ```
  Rotte (tutte autenticate, nessun `@Roles`): `GET/POST /assistant/conversazioni`, `GET/PATCH/DELETE /assistant/conversazioni/:id`; `GET /assistant/impostazioni/conservazione` (tutti), `PUT` (admin).
  Titolo iniziale: tipi dei documenti uniti con « + » (`Determina + Capitolato`; `altro` → `tipoLibero`), senza documenti `Parere`/`Conversazione`. Limiti: 20 conversazioni fissate per operatore (oltre → 409 «massimo 20 conversazioni fissate»), al più 5 documenti nell'intervista.
  Scheduler: cron `0 15 3 * * *` Europe/Rome → `purge()`; log solo il numero cancellato.

- [ ] **Step 1: Test di integrazione che falliscono** (`conversations.integration.spec.ts`, app intera come `norme.integration.spec.ts`, due operatori `anna`, `bruno`):
  - crea con intervista → titolo `Determina + Capitolato`, `documenti: []`, `messaggi: []`;
  - `bruno` su GET/PATCH/DELETE della conversazione di `anna` → 404; elenco di `bruno` non la contiene; anche l'admin → 404;
  - fissa/sblocca; 21ª fissata → 409;
  - `purge(now)` con `ultima_attivita` portata indietro di 7 mesi: cancella la non fissata, tiene la fissata e quella recente; messaggi e documenti cancellati a cascata;
  - conservazione: PUT da operatore 403, da admin `{mesi: 3}` → `purge` usa 3;
  - DTO: azione/tipo fuori elenco → 400; `tipoLibero` oltre 80 → 400; 6 documenti → 400.
- [ ] **Step 2: RED** — `sh .cache/betest.sh`.
- [ ] **Step 3: Implementa** servizio, controller, DTO (`class-validator` come `chat.dto.ts`), scheduler (pattern `norme.scheduler.ts`), inventario delle rotte.
- [ ] **Step 4: GREEN** — backend + tsc spec.
- [ ] **Step 5: Commit** — `feat(assistant): saved conversations with owner-only access and retention`.

### Task 6: documenti — caricamento, registro, strumenti `documento_*`

**Files:**
- Create: `apps/backend/src/assistant/documents.service.ts`, `documents.controller.ts`, `document-tools.ts`, `markdown-blocks.ts`, `markdown-blocks.spec.ts`, `documents.integration.spec.ts`
- Modify: `assistant.module.ts`, `auth/route-security.inventory.spec.ts`

**Interfaces:**
- Consumes: `DocgenClient` (Task 3), `ConversationsService.entity/touch` (Task 5).
- Produces:
  ```ts
  // markdown-blocks.ts — stessa semantica di apply() del Task 2 su una bozza Markdown (blocco = testo tra righe vuote)
  function splitBlocks(md: string): string[]
  function applyBlocks(blocks: string[], edit: RtfEdit): string[]   // EditError-like: throws BlockEditError(message)
  class DocumentsService {
    add(owner, convId, p: { tipo; tipoLibero?; azione; file?: { name: string; data: Buffer } }): Promise<ConversationDocumentInfo>
    replace(owner, convId, numero, file): Promise<ConversationDocumentInfo>   // registro azzerato, revisione_approvata false
    remove(owner, convId, numero): Promise<void>
    undo(owner, convId, numero): Promise<ConversationDocumentInfo>           // toglie l'ultima voce del registro e ricostruisce
    approve(owner, convId, numero): Promise<ConversationDocumentInfo>        // solo azione 'revisionare', altrimenti 409
    download(owner, convId, numero): Promise<{ name: string; data: Buffer }> // RTF corrente o markdownToRtf(bozza)
    messageRtf(owner, convId, messageId): Promise<Buffer>                    // RTF semplice di una risposta (parere)
    tools(conv: Conversation): Promise<DocumentToolset>                       // definizioni + run, vedi sotto
  }
  interface DocumentToolset { definitions: ToolDefinition[]; run(name: string, args: Record<string, unknown>, profile: ContextProfile): Promise<ToolOutcome & { change?: DocumentChange }> }
  ```
  Caricamento: `.rtf` → `formato 'rtf'`, `originale` = file, paragrafi da docgen; `.docx` → `convertToRtf` poi come RTF (`nome_file` quello caricato); `.pdf` → `formato 'markdown'`, bozza = `docgen.markdown`; nessun file → `markdown ''`. Altre estensioni → 400 «formato non ammesso: RTF, DOCX o PDF». `azione 'revisionare'` senza file → 400. Sesto documento → 409.
  Registro: ogni voce `{op, n, testo, prima, dopo}`; file corrente = `rtfApply(originale, registro)` (una chiamata con tutta la sequenza) / `applyBlocks` in sequenza. Per l'annulla stessa ricostruzione senza l'ultima voce.
  Strumenti (`document-tools.ts`, nomi esatti):
  - `documento_elenco()` → righe `n. tipo — azione — modello: nome|nessuno — P paragrafi — M modifiche`;
  - `documento_leggi(doc, dal?, al?)` → `§n testo` (sola lettura segnata `§n [sola lettura] …`), troncato a `profile.maxChars` con l'indicazione del prossimo `dal`;
  - `documento_cerca(testo, doc?)` → `doc §n` + estratto di 200 caratteri, al più 20 risultati, maiuscole/minuscole e accenti ignorati;
  - `documento_sostituisci(doc, n, testo)`, `documento_inserisci_dopo(doc, n, testo)`, `documento_elimina(doc, n)` → esito + paragrafo dopo la modifica; errori del lettore/docgen restituiti al modello come `{error}` (non eccezioni).
  Blocco delle modifiche nel backend: `azione 'parere'` → `{error: 'documento in sola lettura (parere)'}`; `azione 'revisionare'` e `revisione_approvata` false → `{error: "correzioni non ancora approvate dall'operatore: elenca le osservazioni"}`.
  Rotte: `POST /assistant/conversazioni/:id/documenti` (multipart `file?`, `tipo`, `tipoLibero?`, `azione`), `PUT …/documenti/:numero` (multipart `file`), `DELETE …/documenti/:numero`, `POST …/documenti/:numero/annulla`, `POST …/documenti/:numero/approva`, `GET …/documenti/:numero/rtf` (`Content-Disposition` con nome `<tipo>-<numero>.rtf`, mai il nome caricato), `GET …/messaggi/:mid/rtf`.

- [ ] **Step 1: Test unitari che falliscono** (`markdown-blocks.spec.ts`): split su righe vuote multiple; sostituisci/inserisci_dopo(0)/elimina; numero inesistente → errore con il totale; sequenza come nel Task 2.
- [ ] **Step 2: Test di integrazione che falliscono** (`documents.integration.spec.ts`, docgen finto che usa paragrafi e modifiche in memoria):
  - RTF caricato → 1 documento `formato 'rtf'`; PDF → `markdown`; nessun file → bozza vuota; `.txt` → 400; revisionare senza file → 400;
  - strumenti: leggi entro `maxChars` (bozza di 300 paragrafi, profilo piccolo) con «continua da §k»; cerca su tutti i documenti; sostituisci registra `{prima, dopo}`; annulla ripristina;
  - revisione: sostituisci prima di `approva` → `error` e registro invariato; dopo `approva` → ok; `approva` su documento `scrivere` → 409; parere → errore di sola lettura;
  - `bruno` su ogni rotta documento di `anna` (anche download e approva) → 404;
  - download: RTF ricostruito da originale + registro; bozza → `markdownToRtf` chiamato con il testo corrente; nome del file `determina-1.rtf`.
- [ ] **Step 3: RED** — `sh .cache/betest.sh`.
- [ ] **Step 4: Implementa.**
- [ ] **Step 5: GREEN** — backend + tsc spec.
- [ ] **Step 6: Commit** — `feat(assistant): conversation documents with paragraph tools and change log`.

### Task 7: chat sulla conversazione

**Files:**
- Modify: `apps/backend/src/assistant/assistant.service.ts`, `assistant.prompt.ts`, `assistant.controller.ts`, `assistant.service.spec.ts`, `dto/chat.dto.ts`, `auth/route-security.inventory.spec.ts`, `apps/frontend-admin/src/api.ts` (togli `askAssistant`)
- Create: `apps/backend/src/assistant/history.ts`, `history.spec.ts`, test in `conversations.integration.spec.ts`

**Interfaces:**
- Consumes: Task 4–6.
- Produces:
  ```ts
  // AssistantService
  send(owner: string, convId: string, text: string, now?: Date): Promise<ConversationMessage>  // risposta dell'assistente salvata
  // history.ts
  function historyWindow(messages: { ordine: number; ruolo; contenuto: string }[], summarizedUpTo: number, historyChars: number):
    { toSummarize: typeof messages; recent: typeof messages }
  // assistant.prompt.ts
  function interviewLines(intervista: Intervista, docs: ConversationDocumentInfo[]): string
  ```
  Rotta: `POST /assistant/conversazioni/:id/messaggi` `{testo}` (1–8000 caratteri) → `ConversationMessage`. `POST /assistant/chat` e `ChatDto` rimossi.
  Flusso di `send`: lucchetto `UPDATE conversations SET in_corso_dal = now() WHERE id = $1 AND (in_corso_dal IS NULL OR in_corso_dal < now() - interval '15 minutes')` — 0 righe → 409 «l'assistente sta già rispondendo in questa conversazione»; salva il messaggio utente; finestra: se i caratteri dei messaggi non riassunti superano `profile.historyChars`, i più vecchi (fino a scendere sotto metà soglia, mai l'ultimo messaggio utente) vanno al modello con il riassunto precedente e la richiesta «Riassumi in al più 1.500 caratteri i fatti utili alla pratica (dati, decisioni, documenti)», senza strumenti → `riassunto`, `riassunto_fino_a`; messaggi al modello: system (prompt esistente + `interviewLines` + `Riassunto della conversazione: …` se c'è) + recenti; strumenti = `toolset.tools` + `documents.tools(conv).definitions` (solo se ci sono documenti); ciclo strumenti come oggi, `documento_*` instradati a `DocumentToolset.run`; salva la risposta con `steps` e `modifiche`; azzera `revisione_approvata` dei documenti approvati (un giro); `touch`; sblocca nel `finally`.
  `interviewLines` (testo esatto):
  ```
  Pratica: <titolo>.
  Documenti (strumenti documento_*): (1) determina da scrivere, modello caricato, 84 paragrafi; (2) capitolato da revisionare, ….
  Prima di scrivere chiedi i dati che mancano (oggetto, settore, importo, procedura…). In revisione elenca prima le osservazioni numerate: le modifiche sono possibili solo dopo l'approvazione dell'operatore. Nel parere i documenti sono in sola lettura.
  ```
  più per ogni tipo presente una riga di fonti da verificare con `fonti_vigenti`: determina → «bilancio, PEG, incarico del dirigente, regolamenti di settore»; delibera → «statuto, DUP, bilancio»; ordinanza → «statuto, regolamenti di polizia locale»; regolamento → «statuto, regolamenti collegati»; bando/capitolato → «programma degli acquisti, regolamento incentivi».

- [ ] **Step 1: Test unitari che falliscono** (`history.spec.ts`): sotto soglia → `toSummarize` vuoto; sopra soglia → ne riassume abbastanza da scendere sotto metà, mai l'ultimo messaggio utente; `summarizedUpTo` esclude i già riassunti. `assistant.service.spec.ts`: `interviewLines` con due documenti → testo atteso sopra.
- [ ] **Step 2: Test di integrazione che falliscono** (LLM finto come `norme.integration.spec.ts`):
  - messaggio → risposta salvata, `GET` della conversazione la mostra con `steps`; `ultima_attivita` aggiornata;
  - il modello chiama `documento_sostituisci` → `modifiche` nel messaggio, registro aggiornato;
  - due `send` paralleli → uno 409, l'altro 201; dopo la risposta un nuovo invio passa;
  - revisione: approva → il primo giro modifica, il giro dopo `documento_sostituisci` torna errore;
  - profilo piccolo + conversazione lunga → una chiamata di riassunto senza strumenti, `riassunto_fino_a` > 0, la chiamata principale riceve il riassunto e non i messaggi riassunti;
  - strumenti MCP invariati: `ToolsService.toolset()` non contiene `documento_*` (test in `mcp.integration.spec.ts`);
  - `bruno` sui messaggi di `anna` → 404; `POST /assistant/chat` → 404.
- [ ] **Step 3: RED → implementa → GREEN** — backend + tsc spec.
- [ ] **Step 4: Commit** — `feat(assistant): chat on saved conversations with documents and history summary`.

### Task 8: frontend — conversazioni, intervista, documenti

**Files:**
- Create: `apps/frontend-admin/src/conversation-format.ts`, `apps/frontend-admin/tests/conversation-format.spec.ts`, `apps/frontend-admin/src/components/Intervista.tsx`, `DocumentiBar.tsx`
- Modify: `apps/frontend-admin/src/Assistant.tsx`, `api.ts`, `pages/ImpostazioniAssistente.tsx`, `context-format.ts`, `tests/assistant.spec.ts`

**Interfaces:**
- Consumes: rotte dei Task 5–7, tipi del Task 4.
- Produces (`conversation-format.ts`):
  ```ts
  const TIPI_ATTO: { value: TipoAtto; label: string }[]  // Determina, Delibera, Ordinanza, Regolamento, Bando di gara, Capitolato, Altro
  const ATTIVITA: { value: AttivitaAtto; label: string }[] // Scrivere, Revisionare, Parere
  function interviewErrors(s: InterviewState): string[]   // nessun tipo; «altro» senza testo; revisionare con un documento senza file; > 5 documenti; file non .rtf/.docx/.pdf; file > 20 MB
  function documentLabel(d: ConversationDocumentInfo): string // «1. Determina — scrivere — Det_affid.rtf (3 modifiche)»
  function changeLine(c: DocumentChange): string            // «Doc 1 §12 sostituito»
  function sortConversations(list: ConversationSummary[]): ConversationSummary[] // fissate prima, poi data
  ```
  Pagina: colonna «Le mie conversazioni» (Nuova, elenco con spillo e cestino con conferma), intervista a passi (Mantine `Stepper`: attività → documenti multipli con «altro» → per ciascuno «Hai un modello?» con caricamento), barra documenti (Scarica RTF, Sostituisci, Annulla ultima modifica, Togli, «Applica le correzioni» solo per revisionare, «+ Documento»), chat con «Dati consultati» e «Modifiche al documento» (prima/dopo), «Scarica RTF» sotto le risposte nelle conversazioni senza documenti modificabili (parere). Creazione: `POST conversazioni` poi un `POST documenti` per documento; errori di caricamento mostrati sul documento, la conversazione resta. 409 su invio → messaggio «sta già rispondendo».
  Impostazioni assistente: campo «Conservazione conversazioni (mesi)» 1–36 (solo admin modifica).

- [ ] **Step 1: Test che falliscono** (`conversation-format.spec.ts`) per ogni funzione sopra con i casi elencati; `assistant.spec.ts` aggiornato (via `askAssistant`).
- [ ] **Step 2: RED** — `sh .cache/fetest.sh`.
- [ ] **Step 3: Implementa** funzioni, componenti, pagina, api (`listConversations`, `createConversation`, `getConversation`, `updateConversation`, `deleteConversation`, `sendMessage`, `addDocument`, `replaceDocument`, `removeDocument`, `undoDocument`, `approveDocument`, `downloadDocument`, `downloadMessageRtf`, `getRetention`, `saveRetention`).
- [ ] **Step 4: GREEN** — `sh .cache/fetest.sh`, `tsc` e `eslint` del frontend, build.
- [ ] **Step 5: Commit** — `feat(frontend): assistant conversations, interview and documents`.

### Task 9: verifica dal vivo e documentazione

**Files:**
- Modify: `CLAUDE.md` (sezione assistente: conversazioni, documenti, strumenti `documento_*` solo interni, conservazione, `historyChars`), `docs/catalogo-leggi-verifica.md` non toccato.

- [ ] **Step 1: Stack dev** — `docker compose up -d --build docgen backend frontend-admin`; suite completa backend, frontend, docgen.
- [ ] **Step 2: Browser (Playwright)** con un RTF fittizio creato in LibreOffice dentro il container (intestazione, tabella, campo `MERGEFIELD`): intervista «Scrivere · Determina + Capitolato», carica l'RTF per la determina, nessun modello per il capitolato; chiedi una modifica; scarica l'RTF e controlla con `parse` che intestazione e campo siano intatti e che LibreOffice lo converta in PDF; ricarica la pagina → conversazione presente; revisione di un PDF fittizio: osservazioni, «Applica le correzioni», RTF nuovo; secondo operatore non vede la conversazione.
- [ ] **Step 3: CLAUDE.md** aggiornato.
- [ ] **Step 4: Commit** — `docs: saved conversations and RTF documents`.
