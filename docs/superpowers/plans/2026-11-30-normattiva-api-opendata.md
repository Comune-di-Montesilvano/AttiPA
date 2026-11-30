# normattiva-gateway sulle API Open Data — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** il gateway scarica le leggi dalle API ufficiali Open Data di Normattiva (IPZS) invece che dal link
`caricaAKN` non documentato; licenza CC BY 4.0 e avviso «non ufficiale» nell'interfaccia e negli strumenti.

**Architecture:** stessa API interna (`POST /fetch {ref, date?}`, stessa risposta). In `app/source.py` il download
diventa: `dettaglio-atto-urn` (risolve l'URN in modo stretto: tipo, data, numero) → export asincrono AKN
(`nuova-ricerca` avanzata con tipo, giorno, mese, anno, numero) → `conferma-ricerca` → `check-status` fino a 303 con
`x-ipzs-location` → ZIP → XML scelto → `convert_xml` di normattiva2md (resta solo il convertitore).

**Tech Stack:** Python, FastAPI, requests (già dipendenza), normattiva2md `convert_xml`.

**Fonti:** licenza `https://dati.normattiva.it/Dati-disponibili` (CC BY 4.0 dal 01/01/2026); specifica
`https://dati.normattiva.it/assets/come_fare_per/API_Normattiva_OpenData.pdf` (base
`https://api.normattiva.it/t/normattiva.api/bff-opendata/v1/api/v1`, nessuna autenticazione in esercizio).
Prove con curl del 2026-11-30: TUEL, codice civile, D.Lgs. 36/2023 scaricati in 12–24 s.

## Global Constraints

- Nessuna rete nei test (CI): HTTP finto.
- Risposta di `/fetch` invariata (`urn, url, title, markdown, dataGU, codiceRedaz, dataVigenza, sha256`).
- Una richiesta alla volta, pausa tra due fetch; ogni chiamata HTTP con timeout (30 s, ZIP 60 s); attesa
  dell'export entro `DEADLINE` (90 s): fetch intero < timeout del backend (180 s).
- Export `V` (vigente) se la data manca o è oggi o futura: `dataVigenza` dell'export non sceglie la versione
  (verificato: TUEL al 2020-01-01 restituisce il vigente). Data passata: export `M` (multivigente, tutte le versioni)
  e versione con `VIGENZA_<data>` più recente ≤ data (`ORIGINALE` = prima versione).
- Allegato (`;262:2`): all'API va l'URN dell'atto (`;262`), come oggi.
- Avviso: «Fonte: Normattiva (IPZS), licenza CC BY 4.0. Testo non ufficiale: fa fede la Gazzetta Ufficiale.»

## Review Focus

- `dettaglio-atto-urn` 400/404 (URN regionale, tipo sbagliato) → 404 senza export.
- Stato 4 (errore) o 5 (sovraccarico) o `DEADLINE` superata → 502, mai attesa infinita.
- ZIP con più atti o nessun XML → si prende solo la cartella `<TIPO>_<AAAAMMGG>_<numero>` dell'atto chiesto; nessuna → 502.
- ZIP enorme (multivigente) → limite di dimensione; file temporanei rimossi.
- Data passata prima della prima versione → `ORIGINALE`.

---

### Task 1: gateway sulle API Open Data

**Files:** `services/normattiva-gateway/app/source.py`, `tests/test_source.py`, `tests/test_api.py`, `CLAUDE.md`

**Interfaces (produce):**
- `api_urn(urn: str) -> str` — URN senza suffisso di allegato.
- `export_body(atto: dict, date: str | None, today: str) -> dict` — corpo di `nuova-ricerca`.
- `pick_version(names: list[str], folder: str, date: str | None) -> str | None` — file XML da usare.
- `_export(urn: str, date: str | None) -> bytes` — XML dell'atto (sostituisce `_download`); usa `_session()`.

- [ ] Test RED: `api_urn`, `export_body` (V senza data / data futura, M con data passata), `pick_version`
      (vigente, multivigente prima/tra/dopo le versioni, cartella di un altro atto ignorata), `_export` con sessione
      finta (flusso completo, detail 404 → NotFound, stato 4/5 → FetchError, scadenza → FetchError, ZIP senza
      cartella dell'atto → FetchError); test API esistenti adattati a `_export`.
- [ ] Implementazione; rimossi `extract_params_from_normattiva_url`/`download_akoma_ntoso`.
- [ ] pytest nell'immagine dev; prova reale in locale (TUEL vigente e al 2020-01-01); CLAUDE.md; commit.

### Task 2: sync con la data di vigenza vera

Con le API `dataVigenza` è l'inizio della versione vigente (TUEL: 20261007), non più la data della richiesta. Le leggi
già importate hanno `valid_from` = giorno del download, quindi successivo.

**Files:** `apps/backend/src/norme/norme.service.ts` (`syncLaw`), `norme.integration.spec.ts`

- [ ] Test RED: ultima versione dal 2026-11-28, testo cambiato con `dataVigenza` 20261007 → aggiornata quella
      versione (nessuna versione nuova anteriore che resterebbe coperta); data successiva → versione nuova.
- [ ] `syncLaw`: `validFrom <= latest.validFrom` → aggiorna `latest`; commento su `dataVigenza` corretto.

### Task 3: licenza e avviso

**Files:** `apps/backend/src/norme/norme-tools.ts` (`NORMATTIVA_NOTICE`), `assistant.prompt.ts`, `mcp.service.ts`,
`apps/frontend-admin/src/pages/NormaDettaglio.tsx`, `Norme.tsx`, spec norme («Aperti»)

- [ ] Test RED sul testo di `NORMATTIVA_NOTICE` (contiene «CC BY 4.0» e «Gazzetta Ufficiale»).
- [ ] Avviso nel dettaglio delle leggi Normattiva e nella pagina Norme; spec aggiornata.
- [ ] Verifiche backend e frontend; commit.
