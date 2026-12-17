# CLAUDE.md

Guida per Claude Code in questo repository.

## Progetto

AttiPA — redazione assistita di atti amministrativi di un ente locale (determine, ordinanze,
decreti, richieste di variazione di bilancio, atti del personale) a partire da:

- contabilità **Tinn** dell'ente (Firebird, un solo ente per istanza), in sola lettura;
- regolamenti interni (incentivi, opere pubbliche, appalti, verde, polizia locale,
  organizzazione del personale) e leggi nazionali;
- modelli di atto (RTF/DOCX).

IA **agnostica**: endpoint compatibile OpenAI (Ollama, vLLM, LocalAI) come default, provider
cloud solo con contratto e DPA dell'ente. In programma un server MCP nel backend, così i client
ufficiali (Claude Desktop/Code, ChatGPT) possono usare gli stessi strumenti. Gli abbonamenti
personali (Claude Pro/Max) non si collegano dentro l'app: i termini Anthropic lo vietano.

**Dati reali con dati personali** (creditori, stipendi, tributi): mai nel repo, nei test, nei
messaggi di commit, nelle issue. Test solo con dati fittizi.

Rispondere in italiano. Importi in formato italiano (1.234,56 €).

## Architettura

Monorepo pnpm, tutto in Docker (Node/pnpm non servono sull'host). Base e pipeline CI/CD
riprese da ComunicaPA (`../comunicapa`): in caso di dubbio su un pattern, guardare lì.

```
apps/backend/          NestJS 12 (ESM) + TypeScript — API REST (porta 8080)
apps/frontend-admin/   React 19 + Vite 8 + React Router + Mantine — interfaccia operatori (nginx in prod, /api → backend)
packages/shared-types/ @attipa/shared-types — tipi e helper condivisi (formatEuro, JWT operatore)
services/tinn-gateway/ FastAPI + Firebird 5 embedded — sync del backup Tinn e query in sola lettura
services/docgen/       FastAPI + LibreOffice headless — conversione RTF/DOCX/ODT → PDF/DOCX/ODT
postgres               pgvector/pgvector (Postgres 18 + pgvector) — utenti, impostazioni, poi atti e regolamenti
ollama                 modello locale, facoltativo (profilo compose `llm-locale`)
```

Non ancora presenti (prossimi passi): Redis/BullMQ, regolamenti e norme con embedding (pgvector).

### IA

- `apps/backend/src/llm`: interfaccia `LlmProvider` (`chat` con strumenti, `models`), oggi un solo
  provider `openai-compatible` (fetch a `/chat/completions` e `/models`, nessun SDK). Chat sempre
  in streaming SSE: senza, la fetch di Node chiude dopo 300 s senza header (`headersTimeout` di
  undici, «Modello non raggiungibile (UND_ERR_HEADERS_TIMEOUT)»). Argomenti degli strumenti
  accettati sia come stringa JSON (OpenAI) sia come oggetto (Ollama), anche a frammenti.
  `GET /llm/status`: modello, host dell'endpoint (mai la chiave), raggiungibile, modello presente.
- `apps/backend/src/assistant`: conversazioni salvate (sotto). Ciclo strumenti (`AssistantService.chat`): `tinn_info` + uno strumento `tinn_<query>`
  per ogni query della whitelist di tinn-gateway (descrizione = commento in testa al `.sql`,
  parametri tutti obbligatori, numeri passati come stringa convertiti), più `norme_cerca`,
  `norme_articolo`, `norme_indice` e `norme_elenco` (sezione Norme) e `fonti_vigenti` (sezione Fonti). Strumenti riuniti in `tools/ToolsService`. Errori degli strumenti
  restituiti al modello come testo; al massimo `LLM_MAX_STEPS` chiamate, poi una finale senza
  strumenti. Al modello al più 40 righe / 6.000 caratteri per risultato Tinn, con nota sul taglio; in una
  richiesta al più 30.000 caratteri di risultati (`trimToolResults`: i passi già fatti si accorciano dal più
  vecchio, il passo corrente resta intero). Commento in testa ai `.sql` breve: va al modello a ogni chiamata.
  Capitolo di una spesa: `tinn_cerca_capitoli` (radici `TELEVIS|ATTREZZ` su descrizione del capitolo e del PdC).
- **Ragionamento e revisione critica** (`LLM_THINKING`, `chat_template_kwargs.enable_thinking` di vLLM/Qwen3; decide
  solo il backend). Priorità dell'utente: correttezza prima di tutto; velocità solo per le domande semplici.
  Ragionamento a ogni passo con atto, documenti modificabili, allegati o seguito di una conversazione; altrimenti
  passi senza ragionamento. Revisione della bozza (`REVIEW`: affermazioni verificate sui risultati, strumenti usabili,
  risposta rivista salvata; vuota → bozza; evento `revisione`, a video «Bozza: in revisione…») solo con atto,
  documenti da scrivere/rivedere, norme/fonti o più famiglie di strumenti nel giro; leggere gli allegati
  (`documento_elenco/leggi/cerca`) non conta e il seguito di una conversazione da solo nemmeno. `off`: né ragionamento
  né revisione. Titolo e riassunto mai.
- **Parametri del modello** (`LLM_SAMPLING_THINKING` / `LLM_SAMPLING_INSTRUCT`, JSON): i valori della scheda del modello,
  estratti e fonti in `docs/modello-llm.md`. Senza, `temperature 0.1`: con il ragionamento acceso il modello gira in
  tondo. A ogni cambio di modello rileggere la scheda e aggiornare doc e `.env`.
  Prompt di sistema per principi, telegrafico (priorità, verifica, Tinn, norme, premesse); storia compressa
  (`compressHistory`: risposte vecchie dell'assistente senza grassetto, emoji, separatori, righe vuote).
  Banco di prova locale con conversazioni reali (fuori dal repo); il banco vero verrà dalla cronologia di
  tinn-contabilita.
  `off` = mai; `server` = parametro non inviato.
  La risposta riporta gli strumenti usati (`steps`), mostrati all'operatore. Nel log solo utente
  e nomi degli strumenti, mai domande o risultati.
- **Conversazioni** (tabelle `conversations`, `conversation_messages`, `conversation_documents`, a cascata):
  ognuna la vede **solo il proprietario** (altri, admin compreso → 404). `tipo` `chat` | `atto`: menu
  «Conversazioni» (`/assistente`, chat classica, `intervista` null) e «I tuoi atti» (`/atti`, intervista).
  `GET /assistant/conversazioni?tipo=chat|atto`; `POST` con `{tipo:'chat'}` oppure
  `{intervista:{azione: scrivere|revisionare|parere, documenti:[{tipo, tipoLibero?}]}}` (atto, max 5 documenti, titolo
  dai tipi uniti con « + »). Chat: allegati sempre `parere` (sola lettura, solo `documento_elenco|leggi|cerca`),
  nel prompt l'elenco degli allegati al posto dell'intervista; titolo dal modello dopo la prima risposta (chiamata
  senza strumenti, ≤ 60 caratteri, di riserva l'inizio della domanda; mai sopra un titolo dato dall'operatore; tolti
  blocco `<think>`, `#`, `**Titolo:**`).
  `POST …/:id/atto {intervista}`: la chat diventa atto, messaggi conservati, i documenti già caricati prendono
  tipo e attività dalle prime voci (meno voci → 400; già atto o risposta in corso → 409). `GET/PATCH/DELETE …/:id`
  (`titolo`, `fissata`, max 20 fissate → 409; PATCH scrive solo i campi indicati).
  `POST …/:id/messaggi {testo}` (1–8000): lucchetto `in_corso_dal` (un invio alla volta → 409, scade dopo 15 min),
  messaggio e risposta salvati con `steps` e `modifiche`. **Inizio delle richieste stabile** (il server vLLM riusa
  l'inizio identico già letto: 21.800 token 15,2 s → 1,4 s, misura 2026-12-03): prompt di sistema uguale per tutte
  le conversazioni del giorno (data, data del backup Tinn da `info()`, regole), poi un messaggio `user` «Contesto
  della conversazione» (`interviewLines`/`attachmentLines` + riassunto), poi la storia; chiamate finali con gli
  stessi strumenti e `tool_choice: "none"`. Strumenti dello stesso passo in parallelo (`documento_*` in fila).
  `POST …/:id/messaggi/stream`: stesso giro in SSE (`AssistantStreamEvent`: `passo` con parametri, `testo` a frammenti,
  `ricomincia` quando la bozza mostrata viene sostituita (la bozza resta a schermo finché la revisione non scrive), `fine` col messaggio salvato, `errore`); 409/404 prima dello
  stream restano HTTP; header `X-Accel-Buffering: no`. Il frontend usa questa rotta (`sendMessageStream`).
  Query Tinn di disponibilità (`cerca_capitoli`, `disponibilita_capitoli`): `ESERCIZIO` = bilancio in corso, `ANNO` =
  anno della spesa (> ESERCIZIO = pluriennale approvato, non la bozza del bilancio successivo).
  `disponibilita_capitolo` (CAPITOLO, ARTICOLO, ESERCIZIO, ANNO) verifica un capitolo noto (revisione di un atto: per
  primo); mai dedurre «non esiste» da ricerche filtrate o tagliate. `storia_capitolo` con gli anni recenti in cima
  (i risultati Tinn vecchi si accorciano alla testa).
  Oltre `historyChars` (profilo di contesto: 8.000/24.000/100.000) i messaggi più vecchi vanno in un riassunto
  (≤ 1.500 caratteri, senza strumenti, `riassunto_fino_a`) fatto **dopo** la risposta, in background (salvato solo
  se `riassunto_fino_a` è invariato; uno alla volta per conversazione); quel giro manda la storia intera, salvo se
  la storia precedente (senza il messaggio nuovo) supera il doppio del limite (riassunti falliti).
  `cerca_capitoli`: al più 30 righe, `TROVATI` = totale; ultimo creditore senza ANAC e «DIVERSI».
  Prompt: data del backup solo con Tinn raggiungibile; backup di più di un giorno → avviso di dati non aggiornati.
  Conservazione: `app_settings['assistente.conservazione']` `{mesi}` (1–36, default 6; `GET/PUT
  /assistant/impostazioni/conservazione`, PUT admin), cron 03:15 Europe/Rome cancella le non fissate senza attività.
- **Documenti della conversazione** (`documents.service.ts`): `POST …/:id/documenti` (multipart `file?`, `tipo`,
  `tipoLibero?`, `azione`): `.rtf` tale e quale, `.docx` → RTF con LibreOffice, `.pdf` → bozza Markdown, nessun file →
  bozza vuota (revisione e parere richiedono il file). Numero mai riusato (`documenti_creati`). Registro delle
  modifiche (`registro`: op, n, testo, prima, dopo): `…/annulla` ricostruisce dall'originale senza l'ultima voce;
  `PUT …/documenti/:n` sostituisce il file e azzera registro e approvazione; `GET …/documenti/:n/rtf` scarica come
  `<tipo>-<n>.rtf` (mai il nome caricato; bozze via `/rtf/da-markdown`); `GET …/messaggi/:mid/rtf` una risposta.
  Strumenti `documento_elenco|leggi|cerca|sostituisci|inserisci_dopo|elimina` **solo nell'assistente interno, non
  in MCP**. Blocchi nel backend: in `parere` sola lettura; in `revisionare` modifiche solo dopo `…/approva`
  dell'operatore, per un solo giro (poi `revisione_approvata` torna false; un'approvazione data durante la risposta
  vale per il giro dopo). Strumenti di modifica offerti al modello solo con una bozza da scrivere o una revisione
  approvata. `PUT`/`DELETE …/documenti/:n` e `…/annulla` → 409 mentre l'assistente risponde (`in_corso_dal`).
- **I risultati delle query (creditori, importi) vanno al modello**: endpoint senza contratto e
  DPA dell'ente vietati. Default: Ollama del compose, solo rete interna.
- Su CPU un modello da 4B genera ~7 token/s e qwen3 «ragiona» anche sulle risposte brevi: una
  domanda con strumenti richiede minuti (`LLM_TIMEOUT_MS`, default 120 s). In produzione serve
  GPU o un server di inferenza dell'ente.

### Autenticazione

- Login operatori su Active Directory (`apps/backend/src/auth`, da ComunicaPA ma con `ldapts`
  al posto di `ldapjs`, non più mantenuto): bind come utente (`LDAP_USER_DN_TEMPLATE`, `%s` =
  username), ricerca per `sAMAccountName`/`userPrincipalName`, gruppi `LDAP_REQUIRED_GROUP` e
  `LDAP_ADMIN_GROUP` anche annidati (`LDAP_MATCHING_RULE_IN_CHAIN`). `LDAP_ADMIN_USERNAMES` alza
  il ruolo ma non apre l'accesso. Filtri LDAP come oggetti, mai stringhe; username limitato a
  `[A-Za-z0-9._@-]` (finisce nel DN del bind).
- JWT HS256 (`JWT_SECRET`, almeno 32 caratteri fuori dallo sviluppo, altrimenti l'avvio fallisce),
  durata `JWT_EXPIRES_IN_SECONDS` (8 ore). Ruolo nel token: un cambio di gruppo AD vale dal login
  successivo.
- Guard globali (`JwtAuthGuard` + `RolesGuard`): ogni rotta richiede il login salvo `@Public()`;
  `@Roles('admin')` per le rotte di amministrazione. `auth/route-security.inventory.spec.ts`
  elenca le rotte pubbliche ammesse e fotografa la tabella delle autorizzazioni: una rotta nuova
  cambia lo snapshot e va rivista nella PR.
- `LDAP_HOST=mock` (solo sviluppo): admin/admin e operator/operator. Un'istanza avviata una
  volta senza mock scrive `system.authRealSeen` in `app_settings` e da allora rifiuta il mock
  (`auth/auth-mode-lock.ts`). Per tornare in mock in dev:
  `DELETE FROM app_settings WHERE key = 'system.authRealSeen';`
- Operatori in `users` (anagrafica AD aggiornata a ogni login). Frontend: token in
  `localStorage` (`attipa_session`), 401 → ritorno al login.

### Database

- TypeORM 1, schema **solo da migration anche in sviluppo** (niente `synchronize`): migration
  eseguite all'avvio del backend. Entity e migration elencate a mano in
  `database/schema.list.ts` (uno spec controlla che non manchi nulla).
- Migration nuova: modificare le entity, poi generare l'SQL con lo schema builder di TypeORM su
  un DB vuoto (`migrations.integration.spec.ts` fallisce se migration ed entity divergono), e
  scrivere `down()` reversibile. Ultima migration sempre reversibile (rollback provato dal test).

### tinn-gateway

- Ripreso da `tinn-contabilita` (`app/sftp.py`, `app/sync.py`, `app/config.py` copiati):
  download SFTP (prefetch 64, keepalive, chiave host fissata in `/data/known_hosts`), `gbak -c`
  in `/data/tmp`, `os.replace` solo a ripristino riuscito. Sync giornaliera all'ora
  `TINN_SYNC_HOUR` (default 6, `TZ=Europe/Rome`; `app/scheduler.py`, thread nel processo uvicorn,
  **un solo worker**): se fallisce riprova ogni 30 min per 4 ore. Prima sync reale (2026-11-26):
  ≈ 6 min di download + 2 min di `gbak`. A mano (non in contemporanea con quella automatica):
  `docker compose exec tinn-gateway python -m app.sync [--force] [--local-zip /backup/x.zip]`.
- Librerie Firebird copiate dall'immagine ufficiale `firebirdsql/firebird:5.0.3` su
  `python:3.15-slim` (+ `libtommath1`, `libtomcrypt1`, `libicu76`). `firebird.log` è un link
  a `/tmp` (filesystem in sola lettura). Gira come utente 10001; `/data` è il volume `tinn_data`.
- **Nessun SQL libero dalla rete**: solo le query di `services/tinn-gateway/queries/*.sql`
  (`GET /queries`, `POST /queries/{nome}` con `{"params": {...}, "limit": n}`). I segnaposto
  `{NOME}` diventano parametri posizionali del driver (`app/db.py: bind`): `'{NOME}'` tra
  apici = stringa, `{NOME}` senza apici = numero validato. Mai concatenare valori nel testo SQL.
- Query nuove: file `.sql` con commento in testa (scopo, parametri, regole). Le regole di
  calcolo sul DB Tinn (assestato, impegnato, residui, PdC…) sono documentate nel `CLAUDE.md`
  di `tinn-contabilita`: riportarle qui quando una query le usa.
- Query di spesa ed entrata (2026-12-10): `impegni_capitolo` (residui R / competenza C / pluriennale P, liquidato e
  da liquidare), `impegni_cig`, `fatture_fornitore` (liquidato, pagato, note di credito), `liquidazioni_capitolo`
  (determina di liquidazione e mandati: copre gli incentivi senza fissare il capitolo dell'ente), `accertamenti_capitolo`,
  `reversali_capitolo` (filtro `TESTO` su descrizione o debitore). Regole: liquidato di un impegno = liquidazioni con
  `IM_*` = chiave della riga (`IM_ESERCIZIO` = suo esercizio); pagato/incassato = `IMPORTO` di mandati/reversali non
  annullati (`IMP_PAGATO`/`IMP_RISCOSSO` spesso vuoti o 0; dove valorizzato `IMP_RISCOSSO` = `IMPORTO`); annullamenti con
  `COALESCE(x, '') <> 'A'`. Preimpegni non ancora: regole da verificare.
  Chiave di impegni/accertamenti (`ESERCIZIO, ANNO_CREA, SIGLA, NUMERAZIONE, PROGRESSIVO`) unica (verificato 2026-12-10),
  ma lo stesso numero si ripete su sigle diverse (~5.500 casi): etichetta `anno/numero/progressivo` + « sigla N » se ≠ 1.
  Ordine per il taglio a 40 righe del backend: competenza, residui dal più recente, pluriennale; liste di reversali
  e liquidazioni dalla più recente.
- Date: nel dialect 1 `DATE` è un timestamp; `to_json` restituisce solo la data quando l'ora è mezzanotte.
- Test delle query: `tests/test_firebird.py`, schema minimo fittizio per gruppo di query (fixture `capitoli_db`,
  `spesa_db`, `entrata_db`). Nel driver un parametro `None` su CHAR(1) fallisce: NULL con un UPDATE dopo l'insert.
- DB dialect 1, charset `NONE` con byte WIN1252, CHAR con spazi in coda: `app/db.py: to_json`
  decodifica cp1252, toglie gli spazi e arrotonda i double al centesimo.
- Parametro più lungo della colonna confrontata → Firebird «string right truncation» → 400.

### Server MCP

- `apps/backend/src/mcp`: `ALL /mcp` (`/api/mcp` dietro nginx) con `@modelcontextprotocol/server`
  v2 (`createMcpHandler`): protocollo 2026-07-28 e fallback stateless per i client 2025, una
  istanza di `McpServer` per richiesta con gli strumenti di `tools/ToolsService` (gli stessi
  dell'assistente), annotati `readOnlyHint`, risposta JSON. Schemi JSON delle query passati con
  `fromJsonSchema` (validatore ajv incluso nel pacchetto).
- Spento di default (`MCP_ENABLED=false` → 404): i client mandano i dati Tinn al loro modello.
- Autenticazione: niente JWT operatore (`@Public` in allowlist), token personale
  `Authorization: Bearer attipa_pat_<32 byte base64url>`. Tabella `api_tokens`: SHA-256 del token
  (mai in chiaro), prefisso, scadenza (max `MCP_TOKEN_MAX_DAYS`, default 90), revoca, ultimo uso
  (aggiornato al più ogni 5 minuti), max 10 attivi per operatore. `GET/POST /tokens`,
  `DELETE /tokens/:id`: ognuno vede e revoca solo i propri. `PATCH /tokens/:id {contextProfile}` (campo obbligatorio, null = predefinito; 409 su token revocato): profilo di
  contesto proprio del token (colonna `context_profile`, null = quello dell'assistente), anche in creazione.
- Limite noto: il token vale finché non scade o viene revocato anche se l'operatore esce dal
  gruppo AD (il ruolo è quello dell'ultimo login). Scadenza breve per questo.
- Log: utente e nome dello strumento, mai parametri o risultati.

### Ollama

- `docker compose --profile llm-locale up -d ollama`, poi
  `docker compose exec ollama ollama pull qwen3:4b` e `LLM_MODEL=qwen3:4b` nel `.env`.
  Nessuna porta sull'host; modelli nel volume `ollama_data`.

### docgen

- `POST /convert?target=pdf|docx|odt` (multipart `file`, origine .rtf/.docx/.doc/.odt, max 20 MB).
  Ogni conversione in una cartella temporanea con profilo LibreOffice proprio
  (`-env:UserInstallation`): due soffice sullo stesso profilo si bloccano. Nome del file
  caricato mai nella riga di comando.
- RTF a paragrafi (`app/rtf.py`, solo libreria standard): `POST /rtf/paragrafi` → `{paragrafi:[{n, testo,
  modificabile}]}`; `POST /rtf/applica` (multipart `file` + `modifiche` JSON, max 500) → `{rtf (base64), paragrafi}`,
  modifica rifiutata → 422 col messaggio per il modello; `POST /rtf/da-markdown {markdown}` → RTF (pandoc);
  `/convert?target=rtf`. Corpo diviso a `\par`/`\cell`/`\nestcell`; intestazioni, piè, tabelle di font/colori/stili
  saltate; campi, immagini, oggetti e note (richiamo `\chftn` + gruppo `\footnote` = un oggetto, `⟦k: nota: inizio⟧`)
  → segnaposto protetti `⟦k: …⟧` che il testo nuovo deve conservare (la nota resta dove la mette il testo); gruppi
  su più paragrafi → sola lettura; LibreOffice chiude i paragrafi in `{…\par}` (gruppo di sola formattazione =
  terminatore), Word in `{… testo\par }` (graffe dopo il terminatore assorbite); segnalibri nel paragrafo
  modificato rimessi tali e quali; `\nonesttables` saltato. Byte fuori dai paragrafi toccati identici; testo nuovo in un gruppo `{<formato> \uc1 …}`,
  `**`/`*`/`__` → grassetto/corsivo/sottolineato solo col segno attaccato al testo («5 * 3 * 2» resta testo).
  Carattere di riserva dopo un carattere Unicode anche come control word (`\ldblquote`): saltato.
- `POST /markdown` (multipart `file`: .docx .odt .html .htm .rtf .doc .pdf, max 20 MB) →
  `{markdown, warnings}`: import di regolamenti e documenti (ogni import diventa Markdown).
  DOCX/ODT/HTML con pandoc (`--sandbox`: un `<iframe src>` caricato verrebbe scaricato; `--to gfm-raw_html`: niente HTML grezzo; titolo Word dai metadati con `app/title.gfm`), RTF/DOC prima in DOCX con LibreOffice, PDF con
  pypdfium2 (non PyMuPDF: AGPL) + ricucitura righe e rimozione di testata/piè ripetuti.
  `app/markdown.py` fissa i titoli: `#` documento, `##` Parte/Libro/Titolo/Capo, `###` Sezione,
  `####` «Art. N[-bis]» (anche da paragrafi in grassetto). PDF senza testo → 422
  «PDF senza testo (scansione?)». pandoc: .deb della release con `--checksum`, controllato da
  `toolchain-version-check.yml`.
- Test locali come in CI (app e test dal working tree, nell'immagine dev; il container dev
  monta solo `app/`):
  `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/services/docgen:/src:ro" attipa/docgen:dev sh -ec 'pip install -q --require-hashes --no-deps -r /src/requirements-dev.txt; rm -rf app; cp -r /src/app /src/tests .; python -m pytest tests -q'`
  (stesso comando per gli altri servizi Python, cambiando cartella e immagine).

### normattiva-gateway

- `POST /fetch {ref, date?}` → `{urn, url, title, markdown, dataGU, codiceRedaz, dataVigenza, sha256, avvisi}`:
  testo vigente alla data (`!vig=AAAA-MM-GG`, assente = oggi). `ref` = URN
  (`urn:nir:stato:decreto.legislativo:2023-03-31;36`, anche maiuscolo) o permalink
  `https://[www.]normattiva.it/uri-res/N2Ls?urn:…`; allegato (`;262:2`, codice civile) → XML dell'atto che lo
  approva, `urn` della risposta = URN di quell'atto (`;262`); altro o `@originale` → 400 senza chiamate in rete; data
  anteriore alla data dell'atto o all'entrata in vigore (ZIP senza ORIGINALE, prima versione successiva) → 422; atto non trovato (tipo, data o numero sbagliati, leggi regionali) → 404;
  Normattiva irraggiungibile, export non riuscito, atto non convertibile → 502; tempo totale 150 s (attesa del lock
  compresa, backend 180 s): download in corso da troppo → 503, oltre durante il download → 502.
- **API Open Data di Normattiva** (IPZS, licenza **CC BY 4.0** dal 01/01/2026, nessuna autenticazione; specifica
  `https://dati.normattiva.it/assets/come_fare_per/API_Normattiva_OpenData.pdf`), base
  `https://api.normattiva.it/t/normattiva.api/bff-opendata/v1/api/v1`: `atto/dettaglio-atto-urn` (URN stretto:
  400/404 se tipo, data o numero non coincidono) → tipo, giorno, mese, anno, numero → `ricerca-asincrona/nuova-ricerca`
  (AKN, ricerca avanzata; token nel corpo, nessuna email) → `conferma-ricerca` → `check-status/{token}` fino a 303 con
  `x-ipzs-location` → ZIP `<TIPO>_<AAAAMMGG>_<numero>/<dataGU>_<redazionale>_(ORIGINALE|VIGENZA_<data>)_V<n>.xml`.
  Il `dataVigenza` della richiesta **non** sceglie la versione: senza data o con data non passata export `V`
  (vigente), data passata export `M` (multivigente, tutte le versioni: D.Lgs. 36/2023 10 MB) e versione con inizio più
  recente ≤ data. `dataVigenza` della risposta = inizio della versione (dall'XML; TUEL vigente: 20261007; senza data
  nell'XML: dal nome del file nel multivigente, null nel vigente, dove il nome porta il giorno della richiesta), dataGU e
  codice redazionale dal nome del file. Dettaglio con più atti per l'URN: quello con data e numero dell'URN (avviso nel
  log); `check-status` 303 senza link → 502 subito; `stato` anche come testo. Verificato 2026-11-30: TUEL 12 s (al 2020-01-01: 37 s), codice civile 26 s.
- `normattiva2md` (MIT) solo per `convert_xml` (`no_notes=True`: senza blocchi AGGIORNAMENTO, restano i `((…))`).
  Il link `caricaAKN` del sito non si usa più (non documentato). L'URN dell'XML (`FRBRalias urn:nir`) deve
  coincidere con quello chiesto, altrimenti 404. `relevel()` riallinea i soli titoli alla convenzione di docgen.
- Allegati: normattiva2md li appiattisce in una riga sotto `### Allegato`, quindi `<attachments>` è tolto dall'XML prima
  della conversione (`strip_attachments`) e reso a parte (`render_attachments`): `## Allegato X – titolo`, ogni
  `<doc name="Allegato I.1-art. 3">` un `#### Art. N`, tabelle `### Tabella …`; parti non consecutive dello stesso
  allegato raccolte sotto un titolo; titolo dall'indice o, se manca (I.01), dalle prime righe del testo; `<table>` in
  tabella Markdown. Allegati non leggibili (`ParseError`): solo il corpo, `avvisi` nella risposta (log del backend). D.Lgs. 36/2023: 41 allegati, 298
  articoli. TUEL, L. 241/1990, DPR 380/2001 non hanno `<attachments>`.
- `POST /resolve {urn} | {tipo?, anno, numero} | {titolo}` → `{candidati: [{urn, estremi, titolo, codiceRedaz, dataGU,
  vigente}]}` via `ricerca/avanzata` (sincrona: `denominazioneAtto`, `annoProvvedimento`, `numeroProvvedimento`,
  `titoloRicerca`, `classeProvvedimento` 1 senza aggiornamenti / 2 aggiornato / 3 abrogato). Gli abrogati compaiono solo
  con classe 3 (D.Lgs. 50/2016), `dettaglio-atto-urn` non dice nulla dell'abrogazione: per numero una seconda ricerca
  con classe 3 imposta `vigente`. Per titolo (≤ 6 parole, ≤ 80 caratteri, classe 2 poi 1, max 5): l'API ordina per
  data, rilevanza scarsa. Tipi in `TYPE_BY_DENOMINAZIONE` (legge, D.Lgs., D.L., DPR, R.D., costituzionali,
  luogotenenziali); DM e DPCM non risolvibili per estremi.
- `POST /updated {dal, al}` (≤ 366 giorni) → `{atti: [{urn, codiceRedaz, dataUltimaModifica}]}` da `ricerca/aggiornati`
  (verificato 2026-12-01: 49 atti a novembre 2026). Le richieste di `/resolve` e `/updated` passano dallo stesso lock
  e intervallo di `/fetch` (`_throttled_call`).
- Una richiesta alla volta, 2 s tra due richieste, timeout di 30 s per chiamata HTTP (mai oltre il tempo rimasto), ZIP max
  100 MB in un solo buffer. Unico servizio
  che esce verso Normattiva; nessuno stato.
- Il testo Normattiva non ha carattere di ufficialità (fa fede la Gazzetta Ufficiale) e va citata la fonte (CC BY):
  interfaccia e strumenti lo dicono.
- Test CI senza rete (fixture Akoma Ntoso in `tests/fixtures/`, sessione HTTP finta). Prova reale solo in locale:
  `docker run --rm attipa/normattiva-gateway:dev python -c "from app.source import fetch; r=fetch('urn:nir:stato:decreto.legislativo:2023-03-31;36', None); print(r['dataVigenza'], r['markdown'].count('#### Art.'))"`

### Norme (backend, modulo `norme`)

- Tabelle `documents` (kind `legge`|`regolamento`|`piano`|`modello`|`atto_tipo`, source `normattiva`|`upload`,
  `normattiva_urn` unico), `document_versions` (`valid_from`, `draft`|`published`, Markdown, sha256,
  originale in `bytea`), `document_chunks` (un passaggio per articolo, articoli > 2.000 caratteri spezzati per comma;
  `embedding vector` senza dimensione + `embedding_model`; `scope` `corpo`|`allegato`|`transitorie`|`abrogato` e
  `annex` = etichetta dell'allegato, da `chunks.ts`: «Allegato…» in `##`/`###` → allegato; rubrica dell'articolo (se
  l'heading ha « – ») o della sezione con disposizioni transitorie/finali/abrogazioni → transitorie; «((ARTICOLO
  ABROGATO…))» → abrogato). All'avvio `reclassify()` riclassifica se `app_settings['norme.chunker']` <
  `CHUNKER_VERSION` (testo uguale: solo UPDATE, embedding conservati). Full-text: indice GIN a espressione
  `to_tsvector('italian', coalesce(heading,'') || ' ' || text)` (`FTS_EXPR` in `norme/search.ts`, stessa espressione).
- Vigente alla data D: versione `published` con `valid_from <= D` più recente, documento non archiviato.
- **Coda Normattiva** (`law_imports`, `law-queue.service.ts`): ogni chiamata al gateway passa da qui, un lavoro alla
  volta. Azioni `scarica`, `risolvi`, `aggiornati`, `stato`; priorità assistente 0, admin 1, aggiornamento 2,
  catalogo 3; indice unico parziale `(azione, chiave)` sui lavori attivi (richieste uguali condividono il lavoro, la
  priorità sale), claim `FOR UPDATE SKIP LOCKED`, 3 tentativi a 1 e 5 minuti di distanza (`retryDelaysS`; errori
  < 500 subito in `errore`, esito `{status}`), `in_corso` da più di 10 min torna in coda (in `errore` se già al 3°
  tentativo), lavori `fatto` cancellati dopo 30 giorni. `esecutore` (uuid nuovo a ogni presa): l'esito lo scrive solo
  chi ha la presa; allo spegnimento (`enableShutdownHooks`) il lavoro in corso torna in coda senza contare il
  tentativo. Controllo giornaliero e abrogazioni: con più istanze li fa solo chi prende il turno del giorno
  (`app_settings` `normattiva.turno.*`). Dopo un lavoro dell'assistente il consumatore aspetta 1,5 s il seguito (risolvi → scarica) prima di
  un lavoro meno urgente.
- Leggi: `POST /norme/normattiva {ref}` (admin) → lavoro `scarica` e attesa fino a 170 s: 201 con la legge, 202
  `{stato, posizione}` se ancora in coda. `valid_from` = `dataVigenza` del gateway (inizio della versione vigente);
  null → giorno del download, corretto al primo aggiornamento che porta la data (se resta dopo la versione precedente).
  `documents.origine` `catalogo`|`admin`|`assistente`|`aggiornamento`: assistente e admin ripristinano una legge
  archiviata, catalogo e aggiornamento no; l'aggiornamento non crea leggi.
- **Catalogo** (`law-catalog.ts`, 106 leggi statali con aree `LAW_AREAS` e tipi di ente): all'avvio le voci mancanti
  del tipo dell'ente (`app_settings['ente'].tipo`) vanno in coda (origine catalogo). URN verificati con
  `docker compose cp apps/backend/scripts backend:/app/apps/backend/ && docker compose exec backend node
  scripts/verify-law-catalog.ts > docs/catalogo-leggi-verifica.md`. Pagina «Catalogo leggi»: `GET /norme/catalogo`
  (stato per voce, scaricate dall'assistente, contatori), `POST /norme/catalogo/riprova` (admin).
- **Aggiornamento giornaliero** (`NORME_SYNC_HOUR`, default 5, Europe/Rome): lavoro `aggiornati` dal cursore
  `app_settings['norme.aggiornamento'].ultimoControllo` − 2 giorni a oggi, poi `scarica` solo delle leggi nell'elenco
  (per URN o `source_meta.codiceRedaz`); cursore avanzato se non restano errori temporanei (un 4xx, atto sparito,
  non lo blocca); senza cursore → oggi, nessuna chiamata; fermo da oltre 360 giorni → tutte le leggi.
  `POST /norme/normattiva/aggiorna` (admin) → 202 `{leggi}` e controllo di tutte le leggi in background. Confronto per sha256: testo cambiato con data uguale o anteriore all'ultima versione → quella versione
  aggiornata, successiva → versione nuova.
- **Abrogazioni**: domenica alle `NORME_SYNC_HOUR`:30 un lavoro `stato` per legge (`/resolve` per URN): abrogata →
  `documents.abrogata_dal` (fuori da ricerca, articoli ed elenco, `VIGENTI`), di nuovo vigente → NULL, nessun
  candidato → invariata.
- Regolamenti: `POST /norme/upload` (docgen → bozza), `PUT /norme/versioni/:id`, `POST …/pubblica` (serve `validFrom`;
  una sola versione pubblicata per data). Scritture solo admin; bozze invisibili agli operatori. `GET /norme`:
  `draft` = bozza in attesa (solo admin, anche su documenti in vigore), `nextFrom` = prima vigenza futura dei
  documenti senza versione alla data (in elenco, link con `?data=`).
- Embedding (`LLM_EMBED_MODEL`, `/v1/embeddings` dello stesso endpoint o di `LLM_EMBED_BASE_URL`/`LLM_EMBED_API_KEY`, es. secondo vLLM) **in coda nel processo** dopo la pubblicazione,
  a lotti di 32: la pubblicazione non aspetta il modello. Stato in `GET /norme/:id` (`chunks`, `embedded`). Endpoint
  giù o modello cambiato → `POST /norme/embedding/ricalcola`. Coseno solo tra vettori dello stesso `embedding_model`.
- Ricerca `GET /norme/cerca?q=&data=&kind=&limit=&includi=allegati,transitorie`: `websearch_to_tsquery('italian')` +
  coseno esatto (top 50 ciascuno), fusione RRF (k = 60). Nessun passaggio con tutte le parole (domande lunghe del
  modello) → ripiego con almeno una (`anyWordsQuery`: `&` → `|`, frasi tra virgolette intere), `matchedBy` «alcune parole». Senza modello, con l'endpoint giù o oltre
  `NORME_QUERY_EMBED_TIMEOUT_MS` (5 s): solo full-text. Di base solo `corpo`: allegati se la domanda dice
  «allegato/i» o con `includi`, transitorie se dice «transitori»/«abrogazion» o con `includi`, abrogati mai
  (`searchScopes`). Risposta `{hits, excluded:{allegato,transitorie}, alsoIn}`: pertinenti esclusi e altre leggi
  oltre il tetto per documento.
- Bozze: modifica e pubblicazione bloccano la riga (`FOR UPDATE`). Legge archiviata aggiunta di nuovo → ripristinata.
- JSON fino a 10 MB (`setup-app.ts`, usato anche dai test): le bozze in Markdown superano i 100 kB di Express.
- Strumenti del modello (`norme-tools*.ts`, assistente e MCP), contesto **su richiesta** entro il profilo:
  `norme_cerca {domanda, data?, tipo?, leggi?, includi?}` → estratti (paragrafo con più parole cercate, `comma`),
  tetto per documento con nota «trovato anche in», conteggio degli esclusi, `corrispondenza` «solo significato» se
  le parole non ci sono, JSON mai oltre `maxChars` (risultati tolti dal fondo); `norme_articolo {documento,
  articolo, allegato?, comma?, parte?, data?}` → articolo intero se entra, altrimenti elenco dei commi, un comma o
  pezzi (`parte`); con `comma` anche i `commi_collegati` (`amendments.ts: linkedCommi`: commi che lo richiamano,
  «di cui al comma N», o numerati `N-bis`…, non gli abrogati; nominati in nota se non entrano); comma che da una data
  aggiorna un altro («A decorrere dal…, il divieto di cui al comma 1 è riferito a…»: `updatingCommi`) → nota «prevale»,
  anche sull'articolo intero (`vigente_dal` è la data della versione dell'atto, non del comma). Testo che modifica
  un'altra legge («l'articolo 5 del decreto legislativo …, n. 82, è sostituito»: `amendedTargets`) → campo `modifica`
  in `norme_cerca` e nota in `norme_articolo`: il modello legge il testo vigente dell'articolo modificato (prompt e MCP:
  prevale la norma più recente, un comma non basta); `norme_indice {documento, sezione?}` → struttura con numero di articoli (< 2.000 caratteri
  senza sezione); `norme_elenco {testo?, tipo?, area?, anche_da_scaricare?, pagina?}` → senza filtri conteggi per
  area del catalogo (< 1.500 caratteri), altrimenti `id | estremi | titolo`, 25 per pagina, più le voci del catalogo
  «da scaricare»; `normattiva_scarica {estremi}` (unico strumento che scrive, MCP `readOnlyHint: false`): estremi
  (`estremi.ts`: «d.lgs. 152/2006», «legge 7 agosto 1990, n. 241», URN; DM/DPCM → errore) o ≤ 6 parole del titolo
  senza cifre → `risolvi` → un solo candidato vigente → `scarica`, risposta entro 60 s (scaricata, già presente, più
  atti, abrogato, candidati per titolo senza download, in coda con posizione, Normattiva non raggiungibile). Verso
  Normattiva solo estremi o parole del titolo, mai testo della pratica. Nella ricerca le leggi con origine
  `assistente` pesano 0,8 (`ORIGIN_WEIGHT`, `reweigh` dopo RRF).
- Profilo di contesto (`ContextProfile` in shared-types: preset `piccolo`/`medio`/`grande`/`personalizzato`,
  `maxChars`, `results`, `excerptChars`, `perDocument`, `meaningOnly`, limiti `CONTEXT_LIMITS`): admin in
  `app_settings['assistente.contesto']` (`GET/PUT /assistant/impostazioni`, pagina «Impostazioni assistente»),
  dipende dalla finestra del modello; token MCP col profilo proprio o quello admin. Documento per id, estremi
  («d.lgs. 36/2023»: numeri tutti presenti) o parole del titolo (tutte presenti); pari merito → errore con i
  candidati. Date GG/MM/AAAA o ISO; articoli «art. 12 bis» → `12-bis` (`lookup.ts`). Leggi con avviso: testo
  Normattiva non ufficiale, fa fede la GU. Strumenti norme presenti anche con tinn-gateway giù.

### Fonti dell'ente (backend, modulo `fonti`)

- Fonti di contesto per le premesse degli atti (statuto, regolamenti, DUP, bilancio, PEG, PIAO, rendiconto, incarichi…).
  Design: `docs/superpowers/specs/2026-11-29-fonti-ente-design.md`; catalogo e punti da verificare: `…-fonti-catalogo.md`.
- Catalogo come dati nel codice (`fonti/catalog.ts`): per voce area, tipo di validità, livello per tipo di ente
  (`comune`|`provincia`|`citta_metropolitana`|`unione_comuni`, con soglie su popolazione/dipendenti), forma
  semplificata (`variante`), organo, scadenza (anno relativo all'esercizio), ramo di Amministrazione Trasparente,
  modello di citazione, `daVerificare`. Regole pure in `resolve.ts` e `checklist.ts` (nessun DB).
- Tabelle: ente in `app_settings.ente {tipo, nome, atUrl, fineMandato}`; `entity_facts` (popolazione e dipendenti
  per data, per ogni campo vale l'ultimo valore non nullo ≤ D); `org_units` (strutture con validità); `sources`
  (`catalog_key` unica se valorizzata, `document_id` del modulo norme per le fonti con testo); `source_versions`
  (estremi, `valid_from` obbligatoria, `valid_to`, `period_from/to`, `document_version_id`, `replaces_id`);
  `appointments` (ruolo, persona, struttura, interim, atto, durata, `revoked_on` = primo giorno senza effetto).
- Vigenza alla data D (date `AAAA-MM-GG` senza fuso, «oggi» = Europe/Rome):
  - `periodo` (DUP, bilancio, PEG, PIAO): vale il periodo che inizia nell'anno di D, ultima versione con
    `valid_from` ≤ D; altrimenti il periodo precedente in `continuita` (bilancio: «esercizio provvisorio»).
  - `continua` (statuto, regolamenti): nuova versione → la precedente aperta chiusa al giorno prima
    (`closed_by_id`); sovrapposizioni 409; cancellando quella versione la precedente torna aperta (non se chiusa a mano).
  - `atto_annuale` (rendiconto, assestamento…): esercizio dell'ultima scadenza passata; uno per esercizio salvo
    `replacesId`. `atto` (variazioni): atti dell'esercizio di D.
  - Fonti con testo: la versione conta solo se la versione di documento collegata è pubblicata; `valid_from`
    della versione di documento allineata a quella della versione fonte nella stessa transazione.
  - Incarichi: un titolare non interim per struttura (dirigente o responsabile) e per i ruoli unici
    (`RUOLI_UNICI`); lock della struttura o lock consultivo per ruolo. Avvisi: scadenza entro 60 giorni,
    `tiedToMandate` con `fineMandato` passata.
- Stati della checklist: `presente`, `continuita`, `mancante`, `scaduta`, `non_applicabile` (motivo sulla fonte),
  `facoltativa` (voce non obbligatoria assente). Voce non prevista dal tipo di ente ma caricata → `fuoriCatalogo`.
  Dato dell'ente mancante → livello più stringente con avviso.
- Rotte (lettura operatori, scrittura admin): `GET/PUT /fonti/ente`, `POST/DELETE /fonti/ente/dati`,
  `GET /fonti/catalogo?data=`, `GET/POST/PUT/DELETE /fonti/strutture`, `GET/POST /fonti`, `PATCH/DELETE /fonti/:id`,
  `GET/POST /fonti/:id/versioni`, `PUT/DELETE /fonti/versioni/:id`, `GET/POST /fonti/incarichi`, `PUT /fonti/incarichi/:id`
  (anche revoca), `GET /fonti/checklist?data=`, `GET /fonti/vigenti?data=&area=` (citazioni compilate).
- Postgres: FK `ON DELETE RESTRICT` dà `23001` (restrict_violation), non `23503`.
- Frontend (`apps/frontend-admin`): pagine Fonti dell'ente (`/fonti`, checklist alla data), Dettaglio fonte (`/fonti/:id`,
  versioni), Incarichi e strutture (`/incarichi`), Ente (`/ente`); comandi di modifica solo agli admin (`AdminContext`).
  Norme (`/norme`, `/norme/:id`, revisione bozza `/norme/bozze/:id` con anteprima `react-markdown`, niente HTML grezzo).
  Testo di una fonte: «Testo» sulla versione → upload (documento nuovo con `kind` `piano` per aree bilancio/performance,
  poi PATCH `documentId` della fonte) → PUT della versione con `documentVersionId` (`linkTextDto`) → revisione e
  pubblicazione; la data di vigenza della bozza viene dalla versione fonte (`draftPatch` non la reinvia se invariata).
  Logica pura in `fonti-format.ts` (moduli → DTO con vuoti `null`, `documentVersionId` conservato nelle modifiche,
  `parseItDate` per le date digitate: il parser predefinito di Mantine non legge GG/MM/AAAA) testata in `tests/`.
  In sviluppo `tests/` non è montata: `docker compose cp apps/frontend-admin/tests frontend-admin:/app/apps/frontend-admin/`.
  Nuove dipendenze: `pnpm add --lockfile-only` in un container con il repo montato, poi rebuild dell'immagine e
  rimozione del volume `attipa_admin_node_modules` (stesso per il backend: `attipa_backend_node_modules`).
- Un documento norme collegato a una sola fonte (`UQ_sources_document`); bozza collegata a una versione fonte: la
  data di vigenza si cambia solo dalla versione fonte (409 da `PUT /norme/versioni/:id`); `GET /norme/versioni/:id`
  riporta `fonte` (data bloccata, cancellazione e pubblicazione tornano alla fonte). Documento collegato archiviato:
  `Fonte.documentArchived`, `PATCH {documentId: null}` scollega anche le versioni collegate. Conferme con `useConfirm`
  (modale Mantine), mai `window.confirm`; pagine in `React.lazy`, librerie in chunk `react`/`mantine`. Fonti proprie: nome unico
  (maiuscole e spazi ignorati). Voce di catalogo scomparsa → fonte `fuoriCatalogo`.
- Strumento del modello `fonti_vigenti {data?, area?}` (`fonti-tools*.ts`, assistente e MCP, presente anche con
  tinn-gateway giù): fonti vigenti con citazione, incarichi attivi (nomi delle persone: unico canale verso il modello),
  `mancanti` (voci mancanti o scadute, con avvisi e strutture scoperte), avvisi degli incarichi (senza quelli sui
  documenti non collegati); incarichi ordinati per ruolo (unici prima); oltre 15.000 caratteri taglia dalla coda con nota.
  Prompt e istruzioni MCP: estremi delle premesse solo da `fonti_vigenti`, segnalare le mancanti.

## Sviluppo

```bash
cp .env.example .env            # decommentare COMPOSE_FILE per lo sviluppo
docker compose build
docker compose up -d            # http://localhost:${ADMIN_PORT} (API su /api)
```

- `.env` di sviluppo: `POSTGRES_PASSWORD`, `JWT_SECRET` (anche corti in dev) e `LDAP_HOST=mock`.
- Il watch di Nest non vede le modifiche dai bind mount di Windows: `docker compose restart backend`.
- Unica porta sull'host: `ADMIN_PORT` (dal `.env`); con Traefik nessuna (`docker-compose.traefik.yml`).
  Backend, Postgres, gateway e Ollama solo sulla rete interna. In dev il browser chiama `/api` sul server
  Vite, che lo inoltra a `backend:8080` (`vite.config.ts`, come nginx in produzione). Test nel container
  backend, SQL con `docker compose exec postgres psql`.

- Compose diviso come ComunicaPA: `docker-compose.yml` = produzione (immagini ghcr, volumi
  named, `read_only`, `cap_drop: ALL`), `docker-compose.override.yml` = sviluppo (build da
  `Dockerfile.dev`, bind mount). Ogni modifica al compose va pensata per podman rootless
  (Portainer, stack da git).
- Da Git Bash: prefisso `MSYS_NO_PATHCONV=1` sui comandi con percorsi assoluti del container.
- Comandi Docker uno alla volta.

### Test

```bash
# Node (in container, workspace copiato: niente node_modules sull'host). Con Postgres avviato
# girano anche *.integration.spec.ts (DATABASE_URL del container; DB temporanei, mai quello dell'app)
docker compose run --rm --no-deps backend node_modules/.bin/vitest run
# Python (immagine dev + dipendenze di test dal lock con hash)
docker build -q -f services/tinn-gateway/Dockerfile.dev -t tinn-gateway:test .
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD/services/tinn-gateway:/src:ro" tinn-gateway:test sh -ec \
  'pip install -q --require-hashes --no-deps -r /src/requirements-dev.txt; cp -r /src/tests ./tests; python -m pytest tests/ -q'
# Smoke dello stack di produzione (immagini taggate :smoke)
docker compose -f docker-compose.yml -p smoke --env-file <env con IMAGE_TAG=smoke> up -d
COMPOSE="docker compose -f docker-compose.yml -p smoke --env-file <env>" scripts/smoke-stack.sh
```

- `tests/test_firebird.py` crea un DB Firebird dialect 1 vero: il percorso driver + parametri
  è testato senza mock.
- pnpm v11 blocca i lifecycle script: `pnpm install --ignore-scripts` + `pnpm rebuild esbuild`.
- `shared-types` va compilato prima di backend/frontend (`main`/`types` puntano a `dist`).
- Gli spec backend usano `vi` di Vitest per `stubGlobal`/`unstubAllGlobals` (lo shim `jest`
  non li tipizza).

### Dipendenze Python

`requirements.in` → `requirements.txt` con hash, generato con pip-compile nella stessa immagine
Python dei Dockerfile:

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD/services:/w" -w /w python:3.15-slim sh -ec \
  'pip install -q pip-tools; cd <servizio>; pip-compile -q --allow-unsafe --generate-hashes --no-emit-index-url --output-file=requirements.txt --strip-extras requirements.in'
```

## CI/CD

Workflow copiati da ComunicaPA e adattati (vedi `docs/ci-cd-security-baseline.md`, nota in
testa): `tests.yml` (PR: lint/type-check; merge queue: build, test con copertura,
`integration-tests` su Postgres/pgvector, `python-tests` per tinn-gateway e docgen;
required check `python-tests-ok`), `security.yml`, `release.yml` (build, Trivy, firma
cosign, attestazioni, smoke sullo stack completo, poi tag), `security-autofix.yml` (richiede i
secret `BOT_CLIENT_ID`/`BOT_PRIVATE_KEY` della GitHub App), Dependabot.
Immagini: `ghcr.io/comune-di-montesilvano/attipa-{backend,frontend-admin,tinn-gateway,docgen}`.
Ruleset di `main` (merge queue, required check) da configurare sul repo come in ComunicaPA.

**Repo privato senza GitHub Advanced Security** (scelta voluta: il codice mostra la struttura
del DB Tinn, che è del fornitore). Due repo variable riaccendono le parti che lo richiedono:
`CODE_SCANNING=true` (upload SARIF su code scanning, `dependency-review`, `security-alerts.yml`)
e `PUBLIC_REPO=true` (Scorecard, validazione `publiccode.yml`, che scarica gli URL del repo).
Senza variabili i SARIF di Trivy restano artifact della run (`sarif-*`); il blocco su
vulnerabilità resta comunque nell'`exit-code` di Trivy.
