# Fonti dell'ente — backend (PR 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Modulo backend `fonti`: catalogo per tipo di ente, dati dell'ente storicizzati, strutture, fonti con versioni, incarichi, checklist e fonti vigenti alla data.

**Architecture:** Catalogo come dati TypeScript (`fonti/catalog.ts`) + funzioni pure per applicabilità e stato alla data (`fonti/resolve.ts`), testate in unità. Persistenza in cinque tabelle nuove (migrazione `Fonti`); `FontiService` fa CRUD con le regole di validità in transazione; `GET /fonti/checklist` e `GET /fonti/vigenti` caricano i dati e chiamano le funzioni pure.

**Tech Stack:** NestJS 12, TypeORM 1.1, Postgres 18, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-fonti-ente-design.md`, catalogo `docs/superpowers/specs/2026-11-29-fonti-catalogo.md`.

## Global Constraints

- Tabelle: `entity_facts`, `org_units`, `sources`, `source_versions`, `appointments`; impostazioni ente in `app_settings` chiave `ente` `{ tipo, nome, atUrl, fineMandato? }`, `tipo` ∈ `comune | provincia | citta_metropolitana | unione_comuni`.
- Validità: `periodo` | `continua` | `atto_annuale` | `atto` | `incarico`; stati checklist: `presente` | `continuita` | `mancante` | `scaduta` | `non_applicabile` (+ `facoltativa` senza fonte = nessun errore).
- Regola dei periodi: alla data D vale il periodo che inizia nell'anno di D, al suo interno l'ultima versione con `valida_dal` ≤ D; altrimenti `continuita` dal periodo precedente (avviso «termine superato» oltre la scadenza; bilancio → «esercizio provvisorio»).
- `continua`: creando una versione nuova la precedente aperta riceve `valida_al = valida_dal − 1 giorno`; sovrapposizioni → 409.
- `atto_annuale`: esercizio di riferimento = l'ultimo la cui scadenza (giorno/mese del catalogo, nell'anno successivo all'esercizio) è passata alla data.
- Incarichi per struttura (`dirigente`, `responsabile_servizio`): un solo non interim attivo per struttura e data (409 con l'incarico in conflitto); presente se ogni struttura attiva a D ne ha uno attivo, interim compreso.
- Fonti con testo: `sources.document_id`, `source_versions.document_version_id`; `valid_from` della versione di documento sempre uguale a `valida_dal` (aggiornate insieme).
- Scritture `@Roles('admin')`, lettura per operatori; inventario rotte aggiornato; nel log chi e cosa, mai contenuti.
- Schema solo da migrazione registrata in `schema.list.ts`; test di drift a scarto zero.

## Review Focus

- Date al confine: `valida_dal` = D, `valida_al` = D, 29 febbraio, 31/12 → 1/1 tra due trienni; fuso Europe/Rome (date senza ora, mai `new Date()` UTC per «oggi»).
- Ente senza impostazioni o senza dati di popolazione/dipendenti: checklist utilizzabile (soglie non valutabili → voce con avviso «dato dell'ente mancante», mai 500).
- Cambio del tipo di ente: le fonti già caricate per voci ora non applicabili restano e compaiono come «fuori catalogo per il tipo di ente», non spariscono.
- Due versioni con la stessa `valida_dal` sulla stessa fonte, inviate in parallelo: una sola riesce.
- Versione di fonte con testo collegata a una bozza non pubblicata: la checklist non la conta come presente.

---

### Task 1: Catalogo e regole pure

**Files:**
- Create: `apps/backend/src/fonti/catalog.ts`, `catalog.spec.ts`, `resolve.ts`, `resolve.spec.ts`
- Modify: `packages/shared-types/src/index.ts`

**Interfaces:**
- Produces (shared-types): `EnteTipo`, `FonteValidita`, `FonteStato`, `FonteArea`, `CatalogEntry { key; nome; area; validita; regole: Record<EnteTipo, RegolaEnte>; organo: Partial<Record<EnteTipo, string>>; scadenza?: { testo: string; giorno?: number; mese?: number }; testo: 'richiesto' | 'no'; at: { ramo: string; nota?: string }; citazione: string; base: string; daVerificare?: string; ruolo?: AppointmentRole; perStruttura?: boolean }`, `RegolaEnte = { livello: 'obbligatorio' | 'condizionato' | 'facoltativo' | 'non_applicabile'; condizione?: { campo: 'popolazione' | 'dipendenti'; operatore: '<' | '<=' | '>=' | '>'; valore: number; altrimenti: RegolaEnte['livello'] }; nota?: string }`, `AppointmentRole` (elenco dello spec).
- Produces (`catalog.ts`): `CATALOG: CatalogEntry[]`, `catalogEntry(key): CatalogEntry | undefined`.
- Produces (`resolve.ts`), funzioni pure senza DB:
  - `livelloPer(entry, tipo: EnteTipo, facts: { popolazione?: number; dipendenti?: number } | null): { livello; avviso?: string }`
  - `periodoVigente(versions: VersionLike[], d: string): { stato: 'presente' | 'continuita' | 'mancante'; version?: VersionLike }` con `VersionLike { id; periodoDa?: number; periodoA?: number; validaDal: string; validaAl?: string | null; pubblicata: boolean }`
  - `continuaVigente(versions, d): { stato: 'presente' | 'scaduta' | 'mancante'; version? }`
  - `esercizioRiferimento(entry, d): number`, `attoAnnualeVigente(entry, versions, d)`
  - `incarichiStato(entry, appointments: AppointmentLike[], units: UnitLike[], d): { stato; scoperte: UnitLike[]; attivi: AppointmentLike[] }`
  - `addDays(iso: string, n: number): string`, `todayRome(): string` (riusa quello di `norme/references.ts`).

- [ ] **Step 1: test** `catalog.spec.ts`: chiavi univoche; ogni voce ha `regole` per i 4 tipi, `at.ramo`, `citazione`, `base`; voci `incarico` hanno `ruolo`; voci `testo: 'richiesto'` sono `periodo` o `continua`; il catalogo copre le righe della tabella dello spec (statuto, regolamento_consiglio, regolamento_uffici, macrostruttura, regolamento_contabilita, regolamento_controlli, dup, nota_aggiornamento_dup, bilancio_previsione, peg, piao, variazione_bilancio, assestamento, riaccertamento, rendiconto, bilancio_consolidato, piano_flussi_cassa, piano_strategico_metropolitano, smvp, relazione_performance, codice_comportamento, incarico_dirigente, incarico_responsabile_servizio, incarico_eq, segretario, rpct, rtd, dpo, oiv_ndv, revisore, regolamento_entrate, regolamento_contributi, regolamento_incentivi, regolamento_edilizio, regolamento_polizia_locale, manuale_gestione_documentale).
- [ ] **Step 2: test** `resolve.spec.ts`:
  - `livelloPer(peg, 'comune', {popolazione: 4999})` → facoltativo; `5000` → obbligatorio; `dup` semplificato con «fino a» 5.000 (`<=`); `piao` con dipendenti 49/50; facts `null` su voce condizionata → `{livello: 'obbligatorio' o regola base, avviso: 'dato dell\'ente mancante: popolazione'}`; `regolamento_edilizio` provincia → non_applicabile.
  - `periodoVigente`: versioni 2025-2027 e 2026-2028 → al 2026-03-10 vale 2026-2028; solo 2025-2027 → continuita; nessuna → mancante; versione 2026 con `validaDal` 2026-04-15 → al 2026-04-14 continuita, al 2026-04-15 presente; due versioni dello stesso periodo → l'ultima con `validaDal` ≤ D; versione non pubblicata ignorata.
  - `continuaVigente`: confini `validaDal`/`validaAl` inclusivi; solo versioni chiuse prima di D → scaduta.
  - `esercizioRiferimento(rendiconto, '2026-05-10')` → 2025, `('2026-04-30')` → 2024; assestamento 31/7.
  - `incarichiStato`: due strutture attive, una coperta da interim → presente; una scoperta → mancante con `scoperte`; ruolo unico con solo incarichi scaduti → scaduta; revocato_il ≤ D → non attivo.
- [ ] **Step 3:** Run `vitest run fonti`. Expected: FAIL.
- [ ] **Step 4:** Implementa. Contenuto di `CATALOG` dalla tabella di `2026-11-29-fonti-catalogo.md`: livelli e note come in tabella; `daVerificare` su ogni voce la cui regola o organo è marcata [N]/[S]/[I] in tabella (testo breve con il punto aperto); rami AT dagli schemi ANAC (Disposizioni generali › Atti generali; Organizzazione; Personale › Titolari di incarichi dirigenziali; Performance; Bilanci › Bilancio preventivo e consuntivo; Altri contenuti › Prevenzione della corruzione) e nota quando l'ente può pubblicare altrove.
- [ ] **Step 5:** Run. Expected: PASS. Commit `feat(backend): catalogo delle fonti dell'ente e regole di vigenza`.

### Task 2: Schema, ente, strutture

**Files:**
- Create: `apps/backend/src/entities/{entity-fact,org-unit,source,source-version,appointment}.entity.ts`, `apps/backend/src/database/migrations/1796035200000-Fonti.ts`, `apps/backend/src/fonti/{fonti.module,fonti.controller,fonti.service,dto/fonti.dto}.ts`, `apps/backend/src/fonti/fonti.integration.spec.ts`
- Modify: `database/schema.list.ts`, `app.module.ts`, `auth/route-security.inventory.spec.ts` (snapshot), shared-types

**Interfaces:**
- Consumes: Task 1 (`EnteTipo`, `CATALOG`).
- Produces: entità con le colonne dello spec (nomi inglesi: `as_of`, `population`, `employees`, `source`; `code`, `name`, `valid_from`, `valid_to`; `catalog_key`, `name`, `area`, `validity`, `text_required`, `not_applicable_reason`, `at_url`, `document_id`; `source_id`, `period_from`, `period_to`, `organ`, `number`, `register`, `register_unit`, `act_date`, `executive_date`, `valid_from`, `valid_to`, `subject`, `at_url`, `document_version_id`, `replaces_id`, `notes`; `role`, `role_label`, `person`, `org_unit_id`, `interim`, `act_type`, `act_number`, `act_date`, `valid_from`, `valid_to`, `tied_to_mandate`, `revoked_on`, `revoked_by_act`, `notes`; audit `created_by`, `created_at`, `updated_by`, `updated_at`). Indici: `UQ_sources_catalog_key` (unique where not null), `UQ_source_versions_from` su (`source_id`, `valid_from`), FK con CASCADE dalle versioni alla fonte, RESTRICT da appointments a org_units, SET NULL verso documenti.
- Rotte: `GET/PUT /fonti/ente`, `GET/POST /fonti/ente/dati`, `DELETE /fonti/ente/dati/:id`, `GET/POST /fonti/strutture`, `PUT/DELETE /fonti/strutture/:id`, `GET /fonti/catalogo` (catalogo con `livello` calcolato per l'ente alla data `?data=`).

- [ ] **Step 1: test** integration (Postgres temporaneo, pattern di `norme.integration.spec.ts`): ente non impostato → `GET /fonti/ente` 200 `{configurato: false}`; PUT come operatore → 403; PUT admin con `tipo` non valido → 400; dati storicizzati: due righe, `GET /fonti/catalogo?data=` usa quella con `as_of` ≤ data (PEG facoltativo con 4.800 al 2025, obbligatorio con 5.100 al 2026); strutture: chiusura con `valid_to` < `valid_from` → 400; DELETE di struttura con incarichi → 409.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implementa entità, migrazione (scritta a mano, nomi vincoli espliciti come in `Norme`), modulo, DTO con `class-validator` (date `CalendarDate` di `norme/dto`), registrazione in `schema.list.ts` e `app.module.ts`; aggiorna lo snapshot dell'inventario rotte.
- [ ] **Step 4:** Run `vitest run fonti database auth`. Expected: PASS (drift zero). Commit `feat(backend): schema delle fonti, dati dell'ente e strutture`.

### Task 3: Fonti e versioni

**Files:**
- Modify: `fonti/fonti.service.ts`, `fonti.controller.ts`, `dto/fonti.dto.ts`, `fonti.integration.spec.ts`, shared-types

**Interfaces:**
- Consumes: Task 1 (`catalogEntry`), Task 2 (entità).
- Produces: `GET /fonti`, `POST /fonti` (`{catalogKey}` o `{nome, area, validita, testo}`; `catalogKey` di voce `incarico` → 400), `PATCH /fonti/:id` (`notApplicableReason`, `atUrl`, `documentId`), `DELETE /fonti/:id` (409 se ha versioni), `GET /fonti/:id/versioni`, `POST /fonti/:id/versioni`, `PUT/DELETE /fonti/versioni/:id`; tipi `Fonte`, `FonteVersione`.

- [ ] **Step 1: test** integration:
  - `continua`: v1 dal 2024-01-01 aperta, v2 dal 2026-02-01 → v1 `valida_al` 2026-01-31; v3 con `valida_dal` dentro v1 chiusa → 409; v2 con `valida_al` < `valida_dal` → 400.
  - `periodo`: versione senza `periodo_da` → 400; `periodo_a` < `periodo_da` → 400; aggiornamento con `replaces_id` di altra fonte → 400.
  - stessa `valida_dal` inviata due volte in parallelo → una 201, una 409.
  - fonte con testo: `PATCH documentId` a un documento `piano`/`regolamento` esistente; versione con `documentVersionId` di un altro documento → 400; modifica di `valida_dal` su versione collegata a versione di documento pubblicata → `document_versions.valid_from` aggiornata; conflitto con un'altra versione pubblicata dello stesso documento → 409 e nessuna delle due modificata.
  - operatore: GET 200, POST 403.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implementa con transazione e `pessimistic_write` sulla fonte per creazione/modifica delle versioni; `DocumentKind` `'piano'` aggiunto a shared-types e a `KINDS` (nessun altro cambiamento del modulo norme in questa PR).
- [ ] **Step 4:** Run `vitest run fonti norme`. Expected: PASS. Commit `feat(backend): fonti e versioni con regole di validità`.

### Task 4: Incarichi

**Files:**
- Modify: `fonti/fonti.service.ts` (o `appointments.service.ts` se il servizio supera ~400 righe), controller, DTO, integration spec, shared-types

**Interfaces:**
- Consumes: Task 2 (`appointments`, `org_units`).
- Produces: `GET /fonti/incarichi?data=&ruolo=` (attivi alla data se `data`, altrimenti tutti), `POST /fonti/incarichi`, `PUT /fonti/incarichi/:id` (anche revoca), tipo `Incarico`.

- [ ] **Step 1: test** integration: dirigente non interim attivo su struttura S dal 2025-01-01 al 2027-12-31; secondo non interim su S dal 2026-06-01 → 409 con l'id del primo; interim su S nello stesso periodo → 201; ruolo `altro` senza `roleLabel` → 400; ruolo per struttura senza struttura → 400; revoca con `revokedOn` → non più attivo da quella data; due POST paralleli in conflitto → uno solo riesce.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implementa (lock `pessimistic_write` sulla riga della struttura durante il controllo).
- [ ] **Step 4:** Run. Expected: PASS. Commit `feat(backend): incarichi con controllo delle sovrapposizioni`.

### Task 5: Checklist e fonti vigenti

**Files:**
- Create: `apps/backend/src/fonti/checklist.ts` (assemblaggio puro), `checklist.spec.ts`
- Modify: `fonti.service.ts`, `fonti.controller.ts`, integration spec, shared-types, `CLAUDE.md` (sezione «Fonti dell'ente»), `README.md`, `scripts/smoke-stack.sh` (passo «fonti: checklist»)

**Interfaces:**
- Consumes: Task 1–4.
- Produces: `buildChecklist(input: { ente: EnteSettings | null; facts; sources; versions; appointments; units; documentsPublished: Set<string>; publishedUnlinked: { id; title }[] }, d: string): ChecklistItem[]` e `buildVigenti(...)`; `GET /fonti/checklist?data=` → `{ data, ente, items: ChecklistItem[], avvisi: string[] }`; `GET /fonti/vigenti?data=&area=` → `{ data, fonti: FonteVigente[], incarichi: Incarico[] }` con `citazione` compilata dal modello del catalogo (`{organo} {numero} {data} {periodo}`).
  - `ChecklistItem { key; nome; area; livello; stato: FonteStato | 'facoltativa'; versione?; scoperte?; avvisi: string[]; dove: { ramo; url? }; daVerificare?; fuoriCatalogo?: boolean }`.

- [ ] **Step 1: test** `checklist.spec.ts`: ente non configurato → un solo avviso «impostare tipo e nome dell'ente», nessun item; comune 12.000 ab. senza nulla → bilancio, DUP, PEG, PIAO, statuto mancanti, regolamento edilizio mancante, piano strategico assente dall'elenco; provincia → regolamento edilizio non elencato, piano strategico non elencato, organo PIAO «decreto del presidente» con `daVerificare`; fonte non applicabile con motivo → stato `non_applicabile`; fonte con testo collegata a versione di documento in bozza → mancante con avviso «testo non pubblicato»; cambio tipo da comune a provincia con regolamento edilizio caricato → item con `fuoriCatalogo: true`; regolamento pubblicato non collegato → avviso con il titolo; incarico in scadenza entro 60 giorni → avviso; `fineMandato` passata con incarico `tied_to_mandate` → avviso.
- [ ] **Step 2: test** integration: `GET /fonti/checklist?data=2026-03-10` con bilancio 2025-2027 soltanto → `continuita` con avviso «esercizio provvisorio»; `GET /fonti/vigenti?data=` → bilancio 2025-2027 con citazione compilata e dirigente attivo; `data` non valida → 400; operatore può leggere.
- [ ] **Step 3:** Run. Expected: FAIL.
- [ ] **Step 4:** Implementa; documenta in CLAUDE.md (tabelle, regole di vigenza, stati, rotte) e README; passo nello smoke (checklist con ente non configurato → 200).
- [ ] **Step 5:** Run suite completa, lint, tipi (`tsconfig.spec.json` e `tsconfig.build.json`), frontend `tsc -p tsconfig.test.json` (tipi condivisi). Expected: PASS. Build di produzione e smoke. Commit `feat(backend): checklist e fonti vigenti alla data`.
