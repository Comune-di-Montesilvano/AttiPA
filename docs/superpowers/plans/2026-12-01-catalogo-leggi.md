# Catalogo leggi, coda Normattiva e scaricamento a richiesta — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Catalogo curato delle leggi statali vigenti per tipo di ente, scaricato in automatico tramite un'unica coda verso Normattiva, con aggiornamento giornaliero dei soli atti modificati, controllo settimanale delle abrogazioni e strumento `normattiva_scarica` per il modello.

**Architecture:** Il gateway Python aggiunge `POST /resolve` e `POST /updated` (API sincrone `ricerca/avanzata` e `ricerca/aggiornati`) sotto lo stesso lock di `/fetch`. Nel backend la tabella `law_imports` è la coda di **ogni** chiamata al gateway, con un consumatore per replica che prende i lavori con `FOR UPDATE SKIP LOCKED` in ordine di priorità. Catalogo statico in `law-catalog.ts`; i documenti ricordano origine e data di abrogazione.

**Tech Stack:** FastAPI + requests (gateway), NestJS + TypeORM + Postgres (backend), React + Mantine (frontend-admin), vitest, pytest.

**Spec:** `docs/superpowers/specs/2026-12-01-catalogo-leggi-design.md` (sezioni 3–7; sezioni 1–2 fatte nella PR #30).

## Global Constraints

- Solo atti vigenti oggi; licenza CC BY 4.0 con `NORMATTIVA_NOTICE`.
- Unico servizio verso Normattiva: il gateway. Embedding in coda come oggi.
- Verso Normattiva solo estremi e parole del titolo: parole del titolo ≤ 6 e ≤ 80 caratteri; mai nomi, importi o dati delle pratiche.
- Priorità della coda: assistente > admin > aggiornamento > catalogo. Attesa massima di una richiesta interattiva: ~60 s, poi «in coda, posizione N».
- Aggiornamento giornaliero da `/updated` con 2 giorni di sovrapposizione, intervallo ≤ 12 mesi; cursore salvato solo a giro completo.
- Gateway: stesso lock e stesso tempo massimo di `/fetch` (`TOTAL_DEADLINE` 150 s, `MIN_INTERVAL` 2 s).
- Lo script di verifica del catalogo si esegue a mano e prima di ogni rilascio, non in CI; la CI controlla solo la forma.
- Commit in inglese con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; testi dell'interfaccia e messaggi al modello in italiano.

## Fatti verificati sull'API (2026-12-01)

- `POST {API_BASE}/ricerca/avanzata` (sincrona), corpo: `denominazioneAtto`, `titoloRicerca`, `annoProvvedimento`, `numeroProvvedimento`, `giornoProvvedimento`, `meseProvvedimento`, `classeProvvedimento`, `orderType` (`recente`|`vecchio`), `paginazione {paginaCorrente, numeroElementiPerPagina}`. Risposta `listaAtti[]` con `denominazioneAtto`, `annoProvvedimento`, `meseProvvedimento`, `giornoProvvedimento`, `numeroProvvedimento`, `codiceRedazionale`, `dataGU`, `titoloAtto`, `descrizioneAtto`; `numeroAttiTrovati`.
- `classeProvvedimento`: `1` senza aggiornamenti, `2` aggiornato, `3` abrogato. D.Lgs. 50/2016 compare solo con `3`; D.Lgs. 36/2023 con `2` e non con `3`. Senza `classeProvvedimento` escono anche gli abrogati.
- Anno + numero senza `denominazioneAtto` trova L. 241/1990. `titoloRicerca` ordina per data, non per pertinenza (572 risultati per «testo unico enti locali»).
- `POST {API_BASE}/ricerca/aggiornati` corpo `{dataInizioAggiornamento, dataFineAggiornamento}` (ISO datetime) → `listaAtti[]` con gli stessi campi più `dataUltimaModifica`, `ultimiAttiModificanti`; `dataEmanazione` può essere null.
- `atto/dettaglio-atto-urn` **non** distingue gli abrogati (`articoloDataFineVigenza` 99999999 anche su D.Lgs. 50/2016): non usarlo per lo stato.

## Review Focus

1. Normattiva o gateway giù per ore: i lavori finiscono in `errore` dopo i tentativi, `normattiva_scarica` risponde entro ~60 s con l'errore, la coda non si blocca. Test in Task 3 (`errore dopo 3 tentativi, la coda prosegue`) e Task 6 (`gateway giù → messaggio, nessuna attesa oltre il limite`).
2. Due repliche che partono insieme accodano il catalogo due volte o eseguono lo stesso lavoro. Atteso: un lavoro attivo per (azione, chiave), eseguito una volta. Test in Task 3 (`accodamenti contemporanei → una riga`) e Task 4 (`due avvii → nessun duplicato`).
3. Riavvio a metà download: il lavoro `in_corso` resta orfano. Atteso: ripreso dopo 10 minuti. Test in Task 3 (`lavoro in_corso scaduto torna in coda`).
4. Estremi ambigui («152/2006» senza tipo, «legge 1/2020» con più atti, DL convertito) o di un atto abrogato. Atteso: candidati e nessuna scelta a caso; per un abrogato «abrogato, non scaricabile». Test in Task 1 (`più atti → tutti i candidati`) e Task 6 (`solo abrogato → nessun download`).
5. Cursore assente o fermo da più di 12 mesi, oppure `/updated` che fallisce a metà giro. Atteso: niente richiesta fuori limite, cursore invariato se il giro non è completo. Test in Task 5 (`gap > 12 mesi → riscarico completo`, `errore di un lavoro → cursore fermo`).

---

### Task 1: Gateway `/resolve` e `/updated`

**Files:**
- Modify: `services/normattiva-gateway/app/source.py` (dopo `fetch`), `services/normattiva-gateway/app/main.py`
- Test: `services/normattiva-gateway/tests/test_resolve.py`; aggiungere a `test_api.py` le rotte

**Interfaces:**
- Produces (HTTP):
  - `POST /resolve` corpo `{urn?: str, tipo?: str, anno?: int, numero?: str, titolo?: str}` (o `urn`, o `anno`+`numero` con `tipo` facoltativo, o `titolo`) → `{"candidati": [{"urn", "estremi", "titolo", "codiceRedaz", "dataGU", "vigente": bool}]}`. Con `titolo` al massimo 5 candidati, solo vigenti. 400 input non valido, 502 rete, 503 lock occupato.
  - `POST /updated` corpo `{dal: date, al: date}` → `{"atti": [{"urn": str|null, "codiceRedaz", "dataUltimaModifica"}]}`; 422 se `al < dal` o intervallo > 366 giorni.
- Produces (Python): `TYPE_BY_DENOMINAZIONE: dict[str, str]`, `urn_of(atto: dict) -> str | None`, `resolve(urn=None, tipo=None, anno=None, numero=None, titolo=None) -> list[dict]`, `updated(dal: str, al: str) -> list[dict]`.

- [ ] **Step 1: Write the failing tests** (`test_resolve.py`, chiamate HTTP finte con monkeypatch su una funzione `_search(body) -> list[dict]` e `_updated_call(body)`)

```python
def test_urn_of():
    a = {'denominazioneAtto': 'DECRETO LEGISLATIVO', 'annoProvvedimento': '2023', 'meseProvvedimento': '3', 'giornoProvvedimento': '31', 'numeroProvvedimento': '36'}
    assert source.urn_of(a) == 'urn:nir:stato:decreto.legislativo:2023-03-31;36'
    assert source.urn_of({**a, 'denominazioneAtto': 'DECRETO-LEGGE'}).startswith('urn:nir:stato:decreto.legge:')
    assert source.urn_of({**a, 'denominazioneAtto': 'REGIO DECRETO'}).startswith('urn:nir:stato:regio.decreto:')
    assert source.urn_of({**a, 'denominazioneAtto': 'COMUNICATO'}) is None

def test_resolve_per_numero_segna_abrogati(monkeypatch):
    # prima chiamata senza classe: due atti; seconda con classeProvvedimento '3': uno dei due
    ...
    out = source.resolve(anno=2016, numero='50')
    assert [c['vigente'] for c in out] == [True, False]
    assert all(c['urn'] for c in out)

def test_piu_atti_tutti_i_candidati(monkeypatch):  # Review Focus 4
    ...  # 3 atti con anno/numero uguali e tipi diversi
    assert len(source.resolve(anno=2020, numero='1')) == 3

def test_resolve_per_titolo_massimo_5_vigenti(monkeypatch):
    ...  # 8 risultati: corpo con classeProvvedimento '2' e poi '1'; nessun abrogato
    out = source.resolve(titolo='enti locali')
    assert len(out) == 5 and all(c['vigente'] for c in out)

def test_resolve_input_non_valido():
    for kw in ({}, {'titolo': 'a b c d e f g'}, {'titolo': 'x' * 81}, {'anno': 1700, 'numero': '1'}, {'numero': '5'}):
        with pytest.raises(ValueError):
            source.resolve(**kw)

def test_resolve_da_urn_filtra_giorno_e_mese(monkeypatch):
    ...  # due atti 2016 n. 50 con date diverse: tiene solo quello del 2016-04-18
    out = source.resolve(urn='urn:nir:stato:decreto.legislativo:2016-04-18;50')
    assert len(out) == 1

def test_updated_limiti():
    with pytest.raises(source.DateError):
        source.updated('2026-01-10', '2026-01-01')
    with pytest.raises(source.DateError):
        source.updated('2025-01-01', '2026-01-03')
```

In `test_api.py`: `/resolve` 400 su corpo vuoto, `/updated` 422 su intervallo > 366 giorni.

- [ ] **Step 2: Run, verify fail** — Run: `sh .cache/gwtest.sh` — Expected: FAIL `AttributeError: module 'app.source' has no attribute 'urn_of'`.

- [ ] **Step 3: Implement in `source.py`**

`TYPE_BY_DENOMINAZIONE`: `LEGGE`→`legge`, `DECRETO LEGISLATIVO`→`decreto.legislativo`, `DECRETO-LEGGE`→`decreto.legge`, `DECRETO DEL PRESIDENTE DELLA REPUBBLICA`→`decreto.del.presidente.della.repubblica`, `REGIO DECRETO`→`regio.decreto`, `DECRETO DEL PRESIDENTE DEL CONSIGLIO DEI MINISTRI`→`decreto.del.presidente.del.consiglio.dei.ministri`, `DECRETO`→`decreto`, `COSTITUZIONE`→`costituzione`, `LEGGE COSTITUZIONALE`→`legge.costituzionale`, `DECRETO LEGISLATIVO LUOGOTENENZIALE`→`decreto.legislativo.luogotenenziale`. Altre denominazioni → `None` (candidato scartato). Prima di finalizzare la tabella, confrontarla con `GET {API_BASE}/tipologiche/denominazione-atto` e con i risultati reali di `ricerca/avanzata`.

Regole:
- Ogni chiamata passa da `_throttled_call(fn)`, ricavato da `_throttled` (stesso `_lock`, `MIN_INTERVAL`, `TOTAL_DEADLINE`). `_export` resta invariato e passa da lì.
- Per numero: prima chiamata senza `classeProvvedimento`, seconda con `'3'` e gli stessi filtri. `vigente = codiceRedazionale not in abrogati`. Con `urn`: tipo, anno e numero dall'URN, poi si tengono solo i risultati con giorno e mese uguali.
- Per titolo: `classeProvvedimento` `'2'` poi `'1'`, `numeroElementiPerPagina` 5. Validazione: ≤ 6 parole e ≤ 80 caratteri.
- Per anno + numero: anno 1800–anno corrente, numero `^\d{1,5}(-?[a-z]+)?$`. Senza criterio → `ValueError`.
- `updated()`: `al < dal` o più di 366 giorni → `DateError`. Le date si mandano come `AAAA-MM-GGT00:00:00.000Z` e `AAAA-MM-GGT23:59:59.999Z`.

In `main.py`: `ResolveRequest` e `UpdatedRequest` (pydantic, `titolo` max 80, `urn` max 255). Gestione delle eccezioni come `/fetch`.

- [ ] **Step 4: Run, verify pass** — Run: `sh .cache/gwtest.sh` — Expected: tutti verdi (44 + nuovi).

- [ ] **Step 5: Prova reale (una volta, a mano)** — Nel container del gateway: `resolve(urn='urn:nir:stato:decreto.legislativo:2016-04-18;50')` → un candidato con `vigente False`; `resolve(anno=1990, numero='241')` → `urn:nir:stato:legge:1990-08-07;241` con `vigente True`; `updated` sugli ultimi 3 giorni → lista non vuota con `codiceRedaz`.

- [ ] **Step 6: Commit** — `git commit -m "feat(gateway): resolve acts by number or title and list updated acts"`

---

### Task 2: Catalogo delle leggi e verifica degli URN

**Files:**
- Modify: `packages/shared-types/src/index.ts` (tipi del catalogo)
- Create: `apps/backend/src/norme/law-catalog.ts` (solo `import type`: deve girare con `node` senza build), `apps/backend/scripts/verify-law-catalog.ts`, `docs/catalogo-leggi-verifica.md` (esito dello script)
- Test: `apps/backend/src/norme/law-catalog.spec.ts`

**Interfaces:**
- Produces (shared-types):
  - `type LawArea = 'ordinamento' | 'contabilita' | 'personale' | 'contratti' | 'trasparenza' | 'digitale' | 'procedimento' | 'tributi' | 'urbanistica' | 'ambiente' | 'polizia' | 'sociale' | 'istruzione' | 'cultura' | 'commercio' | 'protezione_civile' | 'mobilita' | 'patrimonio' | 'partecipate' | 'elezioni'`;
  - `LAW_AREAS: { value: LawArea; label: string }[]`, con le etichette della spec §4 nell'ordine della spec;
  - `interface LawCatalogEntry { key: string; urn: string; estremi: string; titolo: string; aree: LawArea[]; enti: EnteTipo[] }`.
- Produces (backend): `LAW_CATALOG: readonly LawCatalogEntry[]`, `catalogFor(tipo: EnteTipo): LawCatalogEntry[]`, `catalogByUrn(urn: string): LawCatalogEntry | undefined`.

- [ ] **Step 1: Failing test** (`law-catalog.spec.ts`)

```ts
it('forma delle voci', () => {
  const keys = new Set<string>(); const urns = new Set<string>();
  for (const e of LAW_CATALOG) {
    expect(e.key).toMatch(/^[a-z0-9-]{2,40}$/);
    expect(e.urn).toMatch(/^urn:nir:stato:[a-z.]+:\d{4}-\d{2}-\d{2};\d+[a-z-]*$/);
    expect(e.estremi).toMatch(/^(L\.|D\.Lgs\.|D\.L\.|D\.P\.R\.|R\.D\.|D\.P\.C\.M\.|D\.M\.|Cost\.)( n\.)? ?\d+\/\d{4}$|^Costituzione$/);
    expect(e.titolo.length).toBeLessThanOrEqual(80);
    expect(e.aree.length).toBeGreaterThan(0);
    expect(e.enti.length).toBeGreaterThan(0);
    expect(keys.has(e.key) || urns.has(e.urn)).toBe(false);
    keys.add(e.key); urns.add(e.urn);
  }
});
it('le voci di base ci sono', () => {
  const k = new Set(LAW_CATALOG.map((e) => e.key));
  for (const key of ['tuel', 'l-241-1990', 'dlgs-36-2023', 'dlgs-118-2011', 'dlgs-165-2001', 'dlgs-33-2013', 'l-190-2012', 'dlgs-82-2005', 'dlgs-196-2003', 'codice-civile', 'l-56-2014', 'dlgs-175-2016', 'dpr-380-2001', 'dlgs-152-2006', 'dlgs-285-1992', 'dpr-445-2000', 'dlgs-81-2008', 'dlgs-42-2004']) expect(k.has(key)).toBe(true);
});
it('ogni area ha almeno una voce; ogni tipo di ente ha il TUEL', () => { ... });
it('nessun atto solo modificativo né abrogato noto', () => {
  expect(LAW_CATALOG.find((e) => e.urn.endsWith('2016-04-18;50'))).toBeUndefined(); // D.Lgs. 50/2016 abrogato
  expect(LAW_CATALOG.find((e) => e.urn.endsWith('2024-12-31;209'))).toBeUndefined(); // correttivo
});
it('catalogFor filtra per ente', () => { expect(catalogFor('comune').every((e) => e.enti.includes('comune'))).toBe(true); });
```

- [ ] **Step 2: Run, verify fail** — Run: `MSYS_NO_PATHCONV=1 docker compose exec -T backend sh -c 'cd /app/apps/backend && pnpm exec vitest run src/norme/law-catalog.spec.ts'` — Expected: FAIL, modulo non trovato.

- [ ] **Step 3: Write the catalog**

Cercare per area con `resolve` del gateway (titolo e numero). Copertura attesa: le leggi statali vigenti di uso corrente per un ente locale, alcune centinaia di voci.

Regole della spec §4:
- un decreto-legge punta al DL;
- niente atti solo modificativi;
- `enti` = tipi di ente per cui la legge è di base (es. polizia locale L. 65/1986 → comune e unione; L. 56/2014 → tutti).
- codice civile: `urn:nir:stato:regio.decreto:1942-03-16;262`.

`key` = tipo-numero-anno minuscolo (`dlgs-36-2023`); alias leggibili solo per TUEL (`tuel`) e codice civile (`codice-civile`).

- [ ] **Step 4: Script di verifica** (`scripts/verify-law-catalog.ts`)

Per ogni voce chiama `POST {NORMATTIVA_GATEWAY_URL}/resolve {urn}` e controlla:
- un candidato;
- `vigente`;
- tipo, data e numero dell'URN coincidenti con `urn` del candidato.

Scrive `docs/catalogo-leggi-verifica.md` con data, totali e una riga per ogni voce non conforme. Esce con 1 se qualcosa non torna. Esecuzione: `MSYS_NO_PATHCONV=1 docker compose exec -T backend sh -c 'cd /app/apps/backend && node scripts/verify-law-catalog.ts'` (Node 26 con type stripping; il catalogo importa solo tipi).

- [ ] **Step 5: Run test + script** — Expected: spec verde; script «0 non conformi». Le voci non conformi si correggono nel catalogo, non nel test.

- [ ] **Step 6: Commit** — `git commit -m "feat(norme): catalog of state laws for local authorities with URN check"` (comprende `docs/catalogo-leggi-verifica.md`)

---

### Task 3: Coda unica verso Normattiva

**Files:**
- Create: `apps/backend/src/database/migrations/1796294400000-LawImports.ts` (registrare in `schema.list.ts`), `apps/backend/src/entities/law-import.entity.ts`, `apps/backend/src/norme/law-queue.service.ts`
- Modify: `apps/backend/src/norme/normattiva.client.ts` (`resolve`, `updated`), `apps/backend/src/norme/norme.module.ts`, `apps/backend/src/entities/document.entity.ts`
- Test: `apps/backend/src/norme/law-queue.integration.spec.ts` (Postgres reale come `norme.integration.spec.ts`, gateway finto)

**Interfaces:**
- Schema:
  - `law_imports(id uuid pk, azione varchar(16) check in ('scarica','stato','risolvi','aggiornati'), chiave varchar(255) not null, richiesta jsonb, origine varchar(16) check in ('assistente','admin','aggiornamento','catalogo'), priorita smallint, stato varchar(16) check in ('in_coda','in_corso','fatto','errore') default 'in_coda', tentativi smallint default 0, ultimo_errore text, esito jsonb, richiesto_da varchar(100), creato timestamptz default now(), iniziato timestamptz, finito timestamptz)`.
  - Indice unico parziale `(azione, chiave) WHERE stato IN ('in_coda','in_corso')`.
  - Indice `(stato, priorita, creato)`.
  - Su `documents`: `origine varchar(16) null` (`catalogo`|`assistente`|`admin`) e `abrogata_dal date null`. Le leggi Normattiva già presenti prendono `origine = 'admin'`.
- Produces:
  - `type LawJobAction = 'scarica' | 'stato' | 'risolvi' | 'aggiornati'`, `type LawJobOrigin = 'assistente' | 'admin' | 'aggiornamento' | 'catalogo'`, `PRIORITY: Record<LawJobOrigin, number> = { assistente: 0, admin: 1, aggiornamento: 2, catalogo: 3 }`.
  - `LawQueueService.enqueue(job: { azione: LawJobAction; chiave: string; richiesta?: object; origine: LawJobOrigin; richiestoDa?: string }): Promise<string>` → id. Se c'è già un lavoro attivo con la stessa (azione, chiave), restituisce quello e alza la priorità se quella nuova è più alta.
  - `LawQueueService.wait(id: string, ms: number): Promise<{ stato; esito; errore; posizione: number | null }>`. `posizione` = lavori `in_coda` con priorità migliore o uguale e creati prima, più 1.
  - `LawQueueService.retryErrors(): Promise<number>`, `LawQueueService.summary(): Promise<Record<'in_coda'|'in_corso'|'errore', number>>`.
  - `LawQueueService.register(azione: LawJobAction, handler: (job: LawImport) => Promise<object | null>)`: i gestori li registra `NormeService` (Task 4–6). `risolvi` e `aggiornati` chiamano il client; `scarica` e `stato` li fornisce `NormeService`.
  - `NormattivaClient.resolve(q: { urn?: string; tipo?: string; anno?: number; numero?: string; titolo?: string }): Promise<{ candidati: NormattivaCandidate[] }>`, `NormattivaClient.updated(dal: string, al: string): Promise<{ atti: { urn: string | null; codiceRedaz: string; dataUltimaModifica: string }[] }>`.
  - `interface NormattivaCandidate { urn: string; estremi: string; titolo: string; codiceRedaz: string; dataGU: string; vigente: boolean }`.

Consumatore:
- Un ciclo per replica, avviato in `onModuleInit` e fermato in `onApplicationShutdown`.
- In transazione: `UPDATE law_imports SET stato='in_corso', iniziato=now(), tentativi=tentativi+1 WHERE id = (SELECT id FROM law_imports WHERE stato='in_coda' ORDER BY priorita, creato FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`.
- Esito → `fatto` con `esito`. Errore → `in_coda` se `tentativi < 3`, altrimenti `errore` con `ultimo_errore`. Eccezione: 4xx del gateway (atto inesistente o abrogato) → subito `errore`.
- Coda vuota → attesa 2 s (o risveglio immediato da `enqueue` nella stessa replica).
- `in_corso` con `iniziato < now() - interval '10 minutes'` → torna `in_coda` a ogni presa.
- Lavori `fatto` più vecchi di 30 giorni cancellati una volta al giorno.

- [ ] **Step 1: Failing tests** (`law-queue.integration.spec.ts`)

```ts
it('priorità: assistente prima del catalogo anche se accodato dopo', ...)        // ordine di esecuzione registrato dal gestore finto
it('accodamenti contemporanei → una riga', ...)                                  // Promise.all di 5 enqueue uguali → count 1, stesso id; priorità alzata
it('errore dopo 3 tentativi, la coda prosegue', ...)                             // gestore che lancia sempre: stato errore, tentativi 3; il lavoro dopo è fatto
it('4xx del gateway → errore al primo tentativo', ...)
it('lavoro in_corso scaduto torna in coda', ...)                                 // iniziato = now()-11 min → rieseguito
it('wait restituisce la posizione entro il tempo dato', ...)                     // gestore bloccato: wait(id, 200) → { stato: 'in_coda', posizione: 2 }
it('retryErrors rimette in coda gli errori', ...)
```

- [ ] **Step 2: Run, verify fail** — Run: `... vitest run src/norme/law-queue.integration.spec.ts` — Expected: FAIL, modulo non trovato.
- [ ] **Step 3: Implement** — migration, entity, service e client come nelle Interfaces.
- [ ] **Step 4: Run, verify pass** — stesso comando, poi la suite intera, `tsc --noEmit` ed `eslint src`. Expected: tutto verde.
- [ ] **Step 5: Commit** — `git commit -m "feat(norme): single queue for every Normattiva call"`

---

### Task 4: Download tramite la coda e catalogo all'avvio

**Files:**
- Modify: `apps/backend/src/norme/norme.service.ts` (`addNormattiva`, `syncLaw`, nuovo `importLaw`), `norme.controller.ts`, `norme.scheduler.ts`, `search.ts` (peso per origine), `VIGENTI` (`d.abrogata_dal IS NULL`)
- Test: `apps/backend/src/norme/norme.integration.spec.ts`, `search.spec.ts`

**Interfaces:**
- Consumes: `LawQueueService` (Task 3), `catalogFor`, `catalogByUrn` (Task 2), `FontiService.ente()` per `ente.tipo`.
- Produces:
  - Gestore `scarica`: `NormeService.importLaw(urn: string, origine: 'catalogo'|'assistente'|'admin'|'aggiornamento', by: string): Promise<{ documentId: string; nuovo: boolean; aggiornato: boolean }>`. Documento assente → creato con `origine` (`aggiornamento` non crea mai); presente → `syncLaw`. Archiviato e origine `admin` → torna visibile come oggi; archiviato e origine `catalogo` → non toccato.
  - `NormeService.enqueueCatalog(): Promise<number>`: accoda `scarica`/`catalogo` per ogni voce di `catalogFor(ente.tipo)` senza documento con quell'URN (archiviati compresi). Ente non configurato → 0.
  - `POST /norme/normattiva` (admin) accoda con origine `admin` e attende fino a 150 s. Fatto → `NormaDetail` come oggi; ancora in coda → 202 `{ stato, posizione }`. Gli errori del gateway restano con i codici di oggi (409 se già presente).
  - Ricerca: punteggio RRF × `0.8` per documenti con `origine = 'assistente'`, `1` per gli altri.

- [ ] **Step 1: Failing tests**

```ts
it('addNormattiva passa dalla coda: riga law_imports scarica/admin fatta', ...)
it('catalogo all\'avvio: accoda solo le voci del tipo di ente mancanti', ...)       // ente provincia; una voce già presente, una archiviata → né l'una né l'altra in coda
it('due avvii → nessun duplicato', ...)                                           // Promise.all([enqueueCatalog(), enqueueCatalog()]) → righe = voci mancanti
it('legge con abrogata_dal esclusa da ricerca, articolo ed elenco', ...)
```

In `search.spec.ts`: `peso dell'origine: a parità di posizione vince la legge del catalogo`.

- [ ] **Step 2: Run, verify fail.** — Expected: FAIL sulle asserzioni (nessuna riga in `law_imports`).
- [ ] **Step 3: Implement.** — `NormeScheduler.onModuleInit` chiama `enqueueCatalog()` dopo `reclassify()`; un errore va nel log, l'avvio prosegue.
- [ ] **Step 4: Run, verify pass** — suite intera, tsc, eslint verdi.
- [ ] **Step 5: Commit** — `git commit -m "feat(norme): download catalog laws through the queue at startup"`

---

### Task 5: Aggiornamento giornaliero e controllo settimanale delle abrogazioni

**Files:**
- Modify: `apps/backend/src/norme/norme.service.ts` (`syncNormattiva` riscritto, nuovo `checkRepeals`), `norme.scheduler.ts` (job settimanale, domenica alla stessa ora `NORME_SYNC_HOUR`)
- Test: `apps/backend/src/norme/norme.integration.spec.ts`, `norme.scheduler.spec.ts`

**Interfaces:**
- Consumes: `LawQueueService`, `NormattivaClient.updated`, `NormattivaClient.resolve`.
- Produces:
  - `syncNormattiva(): Promise<NormaSyncResult>` (stesso tipo).
    - Cursore in `app_settings['norme.aggiornamento']` = `{ ultimoControllo: 'AAAA-MM-GG' }`.
    - Senza cursore: scrive oggi e non fa nulla.
    - `oggi − cursore > 360 giorni`: accoda `scarica`/`aggiornamento` per tutte le leggi Normattiva presenti, non archiviate e non abrogate.
    - Altrimenti: lavoro `aggiornati` (chiave `dal..al`) con `dal = cursore − 2 giorni`, `al = oggi`. Poi accoda `scarica` solo per le leggi presenti il cui `sourceMeta.codiceRedaz` o URN è nell'elenco.
    - Attende la fine di tutti i lavori del giro; il cursore va a oggi solo se nessuno è in errore.
  - Gestore `stato`: `resolve({urn})` → candidato con `vigente: false` → `abrogata_dal = oggi` (se non già valorizzata); `vigente: true` → `abrogata_dal = null`; nessun candidato → errore del lavoro, documento invariato.
  - `checkRepeals(): Promise<{ controllate: number; abrogate: number }>`: un lavoro `stato`/`aggiornamento` per legge Normattiva presente.

- [ ] **Step 1: Failing tests** (gateway finto)

```ts
it('solo le leggi nell\'elenco degli aggiornati si riscaricano', ...)            // 3 leggi, /updated ne restituisce 1 (per codiceRedaz) → un solo fetch
it('primo giro senza cursore: cursore a oggi, nessuna chiamata', ...)
it('gap > 12 mesi → riscarico completo', ...)                                    // Review Focus 5
it('errore di un lavoro → cursore fermo', ...)                                   // Review Focus 5
it('sovrapposizione di 2 giorni: dal = cursore − 2', ...)
it('abrogazione: abrogata_dal impostata, legge fuori dalla ricerca', ...)
it('nessun candidato su /resolve → documento invariato', ...)
```

In `norme.scheduler.spec.ts`: job settimanale registrato con il cron della domenica.

- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, verify pass** — suite intera, tsc, eslint.
- [ ] **Step 5: Commit** — `git commit -m "feat(norme): daily update of modified laws only and weekly repeal check"`

---

### Task 6: Strumento `normattiva_scarica` ed elenco del catalogo

**Files:**
- Create: `apps/backend/src/norme/estremi.ts`
- Modify: `apps/backend/src/norme/norme-tools.ts` (definizioni e testi), `norme-tools.service.ts`, `tools/tools.service.ts` (lo strumento è disponibile anche agli utenti MCP non admin), `assistant/assistant.prompt.ts` (una riga: «se una legge manca, `normattiva_scarica` con gli estremi»)
- Test: `apps/backend/src/norme/estremi.spec.ts`, `norme-tools.spec.ts`, `mcp.integration.spec.ts`

**Interfaces:**
- Consumes: `LawQueueService`, `importLaw` (Task 4), `catalogByUrn`, `LAW_AREAS`, profilo di contesto (PR #30).
- Produces:
  - `parseEstremi(s: string): { urn: string } | { tipo: string | null; anno: number; numero: string } | null`. Tipi riconosciuti, con o senza punti e maiuscole: `l`, `legge`, `d.lgs`, `dlgs`, `decreto legislativo`, `d.l`, `dl`, `decreto-legge`, `d.p.r`, `dpr`, `r.d`, `regio decreto`, `d.p.c.m`, `dpcm`. Numero e anno: `152/2006`, `n. 152 del 2006`, `3 aprile 2006, n. 152`.
  - Strumento `normattiva_scarica { estremi: string }` (max 120 caratteri):
    1. Lavoro `risolvi`/`assistente` (chiave = estremi normalizzati), attesa fino a 60 s complessivi.
    2. Un solo candidato vigente → lavoro `scarica`/`assistente` e attesa nel tempo rimasto.
    3. Risposte, entro `profile.maxChars`:
       - «Scaricata: D.Lgs. 152/2006 … — articoli e ricerca per parole disponibili ora, per significato quando gli embedding sono pronti.»
       - «Già presente: …»
       - «Più atti con questi estremi: …» (righe `urn | estremi | titolo`)
       - «Abrogato: non scaricabile.»
       - «Nessun atto trovato» con fino a 5 candidati per titolo, solo se l'input non erano estremi: il testo libero va come `titolo`, validato ≤ 6 parole e ≤ 80 caratteri.
       - «In coda, posizione N: riprova tra qualche minuto.»
       - errore del gateway: «Normattiva non raggiungibile: riprova più tardi.»
  - `norme_elenco` esteso:
    - senza filtri: conteggi per area dalle leggi presenti (voce del catalogo per URN; leggi fuori catalogo in «altre»), < 1.500 caratteri;
    - con `area` o `testo`: righe «chiave | estremi | titolo breve», max 25, con `pagina`;
    - `anche_da_scaricare: boolean` aggiunge le voci del catalogo non presenti, marcate «da scaricare».

- [ ] **Step 1: Failing tests**

```ts
// estremi.spec.ts
expect(parseEstremi('d.lgs. 152/2006')).toEqual({ tipo: 'decreto.legislativo', anno: 2006, numero: '152' });
expect(parseEstremi('Legge 7 agosto 1990, n. 241')).toEqual({ tipo: 'legge', anno: 1990, numero: '241' });
expect(parseEstremi('152/2006')).toEqual({ tipo: null, anno: 2006, numero: '152' });
expect(parseEstremi('urn:nir:stato:legge:1990-08-07;241')).toEqual({ urn: 'urn:nir:stato:legge:1990-08-07;241' });
expect(parseEstremi('determina incarico Rossi 12.000 euro')).toBeNull();
// norme-tools.spec.ts (coda e client finti)
it('un candidato vigente → scaricata', ...)
it('solo abrogato → nessun download', ...)                                     // Review Focus 4: nessun lavoro scarica accodato
it('più candidati → elenco, nessun download', ...)
it('testo libero di oltre 6 parole → errore senza chiamate', ...)
it('gateway giù → messaggio, nessuna attesa oltre il limite', ...)             // Review Focus 1: lavoro in errore → risposta entro 60 s
it('oltre 60 s → in coda con posizione', ...)
it('norme_elenco senza filtri: conteggi per area sotto 1.500 caratteri', ...)
it('norme_elenco anche_da_scaricare: voci mancanti marcate', ...)
```

In `mcp.integration.spec.ts`: `normattiva_scarica` è nell'elenco degli strumenti di un token MCP.

- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, verify pass** — suite intera, tsc, eslint.
- [ ] **Step 5: Commit** — `git commit -m "feat(norme): normattiva_scarica tool and catalog areas in norme_elenco"`

---

### Task 7: Pagina admin «Catalogo leggi»

**Files:**
- Modify: `packages/shared-types/src/index.ts`, `apps/backend/src/norme/norme.controller.ts`, `norme.service.ts`, `apps/frontend-admin/src/api.ts`, `nav.ts`, `App.tsx`, `apps/backend/src/common/route-security.inventory` (spec)
- Create: `apps/frontend-admin/src/pages/CatalogoLeggi.tsx`, `apps/frontend-admin/src/catalog-format.ts`
- Test: `apps/frontend-admin/tests/catalog-format.spec.ts`, `nav.spec.ts`, `apps/backend/src/norme/norme.integration.spec.ts`

**Interfaces:**
- Produces (shared-types):
  - `type CatalogLawStatus = 'presente' | 'in_coda' | 'in_corso' | 'errore' | 'mancante' | 'abrogata' | 'archiviata'`;
  - `interface CatalogLaw { key: string; estremi: string; titolo: string; aree: LawArea[]; urn: string; stato: CatalogLawStatus; errore: string | null; documentId: string | null }`;
  - `interface CatalogResponse { enteTipo: EnteTipo | null; voci: CatalogLaw[]; scaricateDallAssistente: { documentId: string; estremi: string; titolo: string; creato: string }[]; coda: Record<'in_coda'|'in_corso'|'errore', number> }`.
- Rotte:
  - `GET /norme/catalogo` (operatori): solo le voci del tipo dell'ente;
  - `POST /norme/catalogo/riprova` (admin) → `{ rimessi: number }`;
  - l'aggiunta per URN resta `POST /norme/normattiva`; l'archiviazione resta `POST /norme/:id/archivia`.
- Frontend:
  - `catalog-format.ts`: `statusLabel(s: CatalogLawStatus): string`, `statusColor(s): string`, `groupByArea(voci: CatalogLaw[]): { area: LawArea; label: string; voci: CatalogLaw[] }[]` (nell'ordine di `LAW_AREAS`; una voce compare in ogni sua area).
  - Pagina: riepilogo della coda; pulsante «Riprova errori» (admin); campo «Aggiungi per URN o permalink» (admin); voci raggruppate per area con stato ed errore; sezione «Scaricate dall'assistente» con «Archivia» (admin).
  - Voce di menu «Catalogo leggi» (`/catalogo-leggi`) per tutti, dopo «Norme».

- [ ] **Step 1: Failing tests**
  - Frontend:
    - `statusLabel` copre tutti gli stati in italiano;
    - `groupByArea` rispetta l'ordine di `LAW_AREAS` e ripete le voci multi-area;
    - `nav.spec.ts` aggiornato con `/catalogo-leggi` dopo `/norme`.
  - Backend:
    - `GET /norme/catalogo` restituisce lo stato per voce (presente, in_coda, errore con messaggio, abrogata);
    - `riprova` (admin) → 200; operatore → 403.
- [ ] **Step 2: Run, verify fail** — `sh .cache/fetest.sh` e la vitest del backend.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, verify pass** — suite frontend, `vite build`, suite backend, tsc, eslint.
- [ ] **Step 5: Verifica nel browser** — Ente di sviluppo: la pagina mostra le aree. Dopo il riavvio del backend le voci passano da «in coda» a «presente». «Riprova errori» rimette in coda un errore provocato con URN finto.
- [ ] **Step 6: Commit** — `git commit -m "feat(frontend): catalog of laws page with queue status"`

---

### Task 8: Misure sul catalogo e documentazione

**Files:**
- Modify: `CLAUDE.md` (AttiPA: coda, catalogo, rotte del gateway, strumento), `docs/catalogo-leggi-verifica.md` (sezione «Misure»)

- [ ] **Step 1: Misure sul DB di sviluppo** — Catalogo del tipo dell'ente di sviluppo scaricato tutto. Annotare in `docs/catalogo-leggi-verifica.md`: leggi, passaggi totali e per ambito, tempo del giro completo, latenza di `norme_cerca` full-text su 5 query tipo. La latenza della ricerca vettoriale non è misurabile in sviluppo (`LLM_EMBED_MODEL` assente): scriverlo.
- [ ] **Step 2: Prova reale dello strumento** — Dall'assistente o da `/tools`: `normattiva_scarica` con
  - «d.lgs. 152/2006» (già presente o scaricata);
  - «d.lgs. 50/2016» (abrogato);
  - «legge 1/2020» (più atti o uno solo, secondo Normattiva).
- [ ] **Step 3: CLAUDE.md** — Sezione `normattiva-gateway`: `/resolve`, `/updated` e i fatti dell'API di questo piano. Sezione norme: `law_imports`, priorità, cursore, controllo settimanale, `abrogata_dal`, peso 0,8 per le leggi scaricate dall'assistente, comando dello script di verifica.
- [ ] **Step 4: Commit** — `git commit -m "docs: catalog, Normattiva queue and update cycle"`
