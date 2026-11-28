# normattiva-gateway Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** nuovo servizio interno che, dato il riferimento di una legge (URN Normattiva), scarica il testo vigente in Akoma Ntoso e lo restituisce in Markdown con i titoli alla stessa convenzione di docgen (PR 2 di 5).

**Architecture:** FastAPI come tinn-gateway, senza stato. `app/source.py` isola la libreria `normattiva2md` (MIT): `convert_url()` per scaricare e convertire, poi riallineamento dei soli titoli (`#` atto, `##` Parte/Libro/Titolo/Capo, `###` Sezione, `####` Art.) e rimozione del front matter. Unico servizio con uscita verso normattiva.it. Il backend lo userà nella PR 3.

**Tech Stack:** Python 3.15, FastAPI, normattiva2md 2.1.16 (requests, rich), pytest.

**Spec:** `docs/superpowers/specs/2026-11-28-norme-regolamenti-design.md` (sezione «normattiva-gateway»).

## Global Constraints

- Nessuna porta sull'host; immagine `read_only`, `cap_drop: ALL`, utente non root, come tinn-gateway e docgen.
- Dipendenze solo da `requirements.in` (versioni esatte) → `requirements.txt` con hash (pip-compile di CLAUDE.md).
- Nessuna rete nei test di CI: la conversione si prova su un XML Akoma Ntoso salvato in `tests/fixtures/`.
- Una richiesta alla volta verso Normattiva, almeno 2 s tra due richieste.
- Messaggi d'errore in italiano; nessun dato dell'utente verso servizi esterni (User-Agent della libreria, generico).
- Immagine `ghcr.io/comune-di-montesilvano/attipa-normattiva-gateway`.

## Review Focus

- Riferimento non valido o di altro dominio (`http://evil/…`, `urn:nir:` malformato, testo libero): 400 senza nessuna richiesta in rete (Task 1).
- Normattiva irraggiungibile, atto inesistente, XML vuoto (`convert_url` → `None` o eccezione `requests`): 502 con messaggio, mai 500 (Task 1).
- Articoli «Art. 16-bis.» / «Art. 16 bis» / titoli senza trattino dal Markdown della libreria: `#### Art. 16-bis – Titolo` (Task 1).
- Due richieste contemporanee: serializzate, la seconda attende (Task 1).
- Il servizio va registrato in tutti i punti dove compaiono gli altri servizi (firma, scansione, test, pulizia GHCR, autofix), altrimenti l'immagine non viene firmata o verificata (Task 2).

---

### Task 1: Servizio e conversione

**Files:**
- Create: `services/normattiva-gateway/app/__init__.py`, `app/main.py`, `app/source.py`, `requirements.in`, `requirements.txt`, `requirements-dev.in`, `requirements-dev.txt`, `Dockerfile`, `Dockerfile.dev`
- Test: `services/normattiva-gateway/tests/__init__.py`, `tests/conftest.py`, `tests/fixtures/dlgs36.xml`, `tests/test_source.py`, `tests/test_api.py`

**Interfaces:**
- Produces (usato dal backend nella PR 3): `POST /fetch` JSON `{"ref": str, "date": "AAAA-MM-GG" | null}` → 200
  `{"urn", "url", "title", "markdown", "dataGU", "codiceRedaz", "dataVigenza", "sha256"}` (`sha256` del Markdown);
  400 riferimento non valido; 502 Normattiva non raggiungibile o atto non convertibile. `GET /health`.
- `source.py`:
  - `parse_ref(ref: str) -> str` URN canonico. Accetta `urn:nir:…` o `https://www.normattiva.it/uri-res/N2Ls?urn:nir:…`; regex URN `^urn:nir:[a-z]+(\.[a-z]+)*:[a-z]+(\.[a-z]+)*:\d{4}-\d{2}-\d{2}(;[0-9]+[a-z]*)?$`; suffissi `!vig=…`, `@originale`, `~art…` tolti; altrimenti `ValueError('riferimento non valido: indicare l\'URN Normattiva (urn:nir:…)')`.
  - `law_url(urn: str, date: str | None) -> str` = `https://www.normattiva.it/uri-res/N2Ls?{urn}!vig={date or ''}`.
  - `relevel(md: str) -> str`: toglie il front matter YAML iniziale; sulle sole righe che iniziano con `#`: primo titolo → `#`; testo `^Art\.\s*(\d+)\s*[-‐–]?\s*(bis|ter|…|decies)?\.?\s*(?:[-–—]\s*(.*))?$` (case-insensitive) → `#### Art. N[-suffisso][ – titolo]`; `^(Parte|Libro|Titolo|Capo)\b` → `##`; `^Sezione\b` → `###`; altri → `###`. Testo non toccato.
  - `fetch(ref: str, date: str | None) -> dict` (forma della risposta): `convert_url(url, quiet=True, no_notes=True)`; `None` o eccezione → `FetchError`. Lock di modulo + `MIN_INTERVAL = 2.0` s dall'ultima richiesta.

- [ ] **Step 1: Struttura e dipendenze.** Copia l'impianto di `services/tinn-gateway` (Dockerfile con utente 10001, `PYTHONDONTWRITEBYTECODE`, `TZ`, healthcheck via `/health`; `PKG_REFRESH` e `apt-get upgrade` solo se servono pacchetti: qui no). `requirements.in`: `fastapi`, `uvicorn`, `normattiva2md==2.1.16` con versioni esatte come docgen; `requirements-dev.in` come docgen (`-c requirements.txt`, pytest, httpx2). pip-compile per entrambi. Fixture `tests/fixtures/dlgs36.xml`: atto AKN minimo con `docTitle`, un `chapter` «Capo I PRINCIPI», articoli `Art. 1.` (heading «Principio del risultato», commi 1 e 2 con `((…))`) e `Art. 2-bis.` (heading «Fiducia»).

- [ ] **Step 2: Write the failing tests**

```python
# tests/test_source.py
import pytest
from normattiva2md import convert_xml
from app.source import law_url, parse_ref, relevel

URN = 'urn:nir:stato:decreto.legislativo:2023-03-31;36'

def test_parse_ref():
    assert parse_ref(URN) == URN
    assert parse_ref('https://www.normattiva.it/uri-res/N2Ls?' + URN + '!vig=2025-01-01') == URN
    for bad in ('http://evil.example/x', 'urn:nir:stato', 'decreto 36/2023', URN + ' OR 1=1'):
        with pytest.raises(ValueError):
            parse_ref(bad)

def test_law_url():
    assert law_url(URN, None) == 'https://www.normattiva.it/uri-res/N2Ls?' + URN + '!vig='
    assert law_url(URN, '2025-01-01').endswith('!vig=2025-01-01')

def test_relevel_su_fixture():
    md = relevel(convert_xml('tests/fixtures/dlgs36.xml', quiet=True, no_notes=True).markdown)
    assert not md.startswith('---')
    assert md.splitlines()[0].startswith('# ')
    assert '#### Art. 1 – Principio del risultato' in md
    assert '#### Art. 2-bis – Fiducia' in md
    assert '\n## ' in md and '((' in md

def test_relevel_titoli_vari():
    md = relevel('# Atto\n\n### Art. 16 bis. - Prova\n\n#### Sezione II\n\n### Art. 3.\n\nTesto # non titolo')
    assert '#### Art. 16-bis – Prova' in md and '### Sezione II' in md and '#### Art. 3\n' in md
    assert 'Testo # non titolo' in md
```

```python
# tests/test_api.py
import threading, time
from fastapi.testclient import TestClient
from normattiva2md import convert_xml
from app import main, source

client = TestClient(main.app)
URN = 'urn:nir:stato:decreto.legislativo:2023-03-31;36'

def fake_convert(url, **kw):
    r = convert_xml('tests/fixtures/dlgs36.xml', quiet=True, no_notes=True,
                    metadata={'dataGU': '20230331', 'codiceRedaz': '23G00044', 'dataVigenza': '20261128'})
    r.url = url
    return r

def test_fetch(monkeypatch):
    monkeypatch.setattr(source, 'convert_url', fake_convert)
    monkeypatch.setattr(source, 'MIN_INTERVAL', 0)
    r = client.post('/fetch', json={'ref': URN})
    assert r.status_code == 200, r.text
    b = r.json()
    assert b['urn'] == URN and b['dataVigenza'] == '20261128' and b['codiceRedaz'] == '23G00044'
    assert b['url'].endswith('!vig=') and len(b['sha256']) == 64
    assert '#### Art. 1 – Principio del risultato' in b['markdown']

def test_riferimento_non_valido_senza_rete(monkeypatch):
    calls = []
    monkeypatch.setattr(source, 'convert_url', lambda *a, **k: calls.append(a))
    assert client.post('/fetch', json={'ref': 'http://evil.example/x'}).status_code == 400
    assert client.post('/fetch', json={'ref': URN, 'date': '31/12/2025'}).status_code == 422
    assert calls == []

def test_normattiva_non_raggiungibile(monkeypatch):
    import requests
    monkeypatch.setattr(source, 'MIN_INTERVAL', 0)
    def boom(*a, **k): raise requests.ConnectionError('x')
    monkeypatch.setattr(source, 'convert_url', boom)
    assert client.post('/fetch', json={'ref': URN}).status_code == 502
    monkeypatch.setattr(source, 'convert_url', lambda *a, **k: None)
    assert client.post('/fetch', json={'ref': URN}).status_code == 502

def test_richieste_serializzate(monkeypatch):
    active, peak = [0], [0]
    def slow(url, **kw):
        active[0] += 1; peak[0] = max(peak[0], active[0]); time.sleep(0.2); active[0] -= 1
        return fake_convert(url)
    monkeypatch.setattr(source, 'convert_url', slow)
    monkeypatch.setattr(source, 'MIN_INTERVAL', 0)
    ts = [threading.Thread(target=lambda: client.post('/fetch', json={'ref': URN})) for _ in range(3)]
    [t.start() for t in ts]; [t.join() for t in ts]
    assert peak[0] == 1
```

- [ ] **Step 3: Build e test rossi**

Run: `docker compose build normattiva-gateway` (servizio dev, Task 2 lo registra: per ora `docker build -f services/normattiva-gateway/Dockerfile.dev -t attipa/normattiva-gateway:dev .`) poi il comando test come docgen (`docker run … attipa/normattiva-gateway:dev` con `services/normattiva-gateway` montato, `cp -r /src/app /src/tests .`, `python -m pytest tests -q`).
Expected: FAIL, `ModuleNotFoundError: No module named 'app.source'`

- [ ] **Step 4: Implement `source.py` e `main.py`** (`date` validata da Pydantic come `datetime.date | None` → 422; `ValueError` → 400; `FetchError` → 502 «Normattiva non raggiungibile o atto non trovato»).

- [ ] **Step 5: Test verdi**

Expected: 8 passed

- [ ] **Step 6: Prova reale (solo in locale, non in CI)**: `docker run --rm attipa/normattiva-gateway:dev python -c "from app.source import fetch; r=fetch('urn:nir:stato:decreto.legislativo:2023-03-31;36', None); print(r['title'], r['dataVigenza'], r['markdown'].count('#### Art.'))"`
Expected: titolo del Codice dei contratti, data di vigenza, circa 229 articoli (`#### Art.` ≥ 200).

- [ ] **Step 7: Commit**

```bash
git add services/normattiva-gateway
git commit -m "feat(normattiva-gateway): leggi vigenti da Normattiva in Markdown"
```

### Task 2: Registrazione del servizio in compose, CI, release e documentazione

**Files:**
- Modify: `docker-compose.yml` (servizio con `<<: *hardening`, `read_only`, `tmpfs /tmp`, `attipa-net`, healthcheck; immagine nella `cosign verify` di `verify-images`), `docker-compose.override.yml` (build da `Dockerfile.dev`, bind di `app/`), `.github/workflows/{release,security,tests,ghcr-cleanup,security-autofix}.yml`, `.github/dependabot.yml`, `.trivyignore.yaml` (solo se serve), `scripts/{smoke-stack.sh,verify-images.sh,rebuild-check.sh}`, `scripts/security/{autofix.config.json,pip_fix.py}`, `scripts/security/test/config.test.mjs`, `README.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `docs/ci-cd-security-baseline.md`

**Interfaces:**
- Consumes: immagine e `/health`, `/fetch` di Task 1.

- [ ] **Step 1: Elenco dei punti.** Run: `grep -rln "docgen" --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.cache --exclude-dir=services --exclude-dir=superpowers .`. In ogni file trovato, ovunque compaia l'elenco dei servizi (`tinn-gateway`, `docgen`), aggiungere `normattiva-gateway` con la stessa forma; le righe specifiche di docgen (LibreOffice, pandoc, pip-compile con l'immagine di docgen) restano com'erano.

- [ ] **Step 2: Smoke dello stack** (`scripts/smoke-stack.sh`): servizio nell'elenco «servizi in esecuzione» e «filesystem in sola lettura»; passo nuovo «normattiva-gateway: riferimento non valido → 400» (nessuna rete verso Normattiva nello smoke).

- [ ] **Step 3: Test di configurazione dei controlli.** Run: `node --test scripts/security/test/` e `python -m unittest discover -s scripts/security/test -p "test_*.py"` (nell'immagine docgen, come in CI).
Expected: tutti passed.

- [ ] **Step 4: Verifica del cablaggio.** Run: `for f in $(grep -rln "docgen" … ); do grep -q normattiva-gateway "$f" || echo "MANCA: $f"; done`
Expected: solo file specifici di docgen (`toolchain-version-check.yml`, eventuali righe pip-compile); ogni esclusione motivata nel ledger.

- [ ] **Step 5: Build di produzione e smoke.** `docker build -f services/normattiva-gateway/Dockerfile -t ghcr.io/comune-di-montesilvano/attipa-normattiva-gateway:smoke .` poi smoke con `ADMIN_PORT=3300`.
Expected: tutti OK, compreso il passo nuovo.

- [ ] **Step 6: Documentazione.** README (tabella servizi), CLAUDE.md (sezione «normattiva-gateway»: `/fetch`, URN, `!vig=`, testo non ufficiale, limite di 2 s, unico servizio con uscita verso normattiva.it, prova reale fuori CI).

- [ ] **Step 7: Commit, PR, merge automatico**

```bash
git add -A
git commit -m "feat(normattiva-gateway): servizio in compose, CI, release e smoke"
```
