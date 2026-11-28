import threading
import time

import requests
from fastapi.testclient import TestClient

from app import main, source

client = TestClient(main.app)
URN = 'urn:nir:stato:decreto.legislativo:2023-03-31;36'
FIXTURE = 'tests/fixtures/dlgs36.xml'
PARAMS = {'dataGU': '20230331', 'codiceRedaz': '23G00044', 'dataVigenza': '20261128'}


def fake_download(calls=None):
    def download(url, path):
        if calls is not None:
            calls.append(url)
        with open(FIXTURE, 'rb') as src, open(path, 'wb') as dst:
            dst.write(src.read())
        return dict(PARAMS)
    return download


def setup(monkeypatch, download):
    monkeypatch.setattr(source, '_download', download)
    monkeypatch.setattr(source, 'MIN_INTERVAL', 0)


def test_health():
    assert client.get('/health').json() == {'status': 'ok'}


def test_fetch(monkeypatch):
    setup(monkeypatch, fake_download())
    r = client.post('/fetch', json={'ref': URN})
    assert r.status_code == 200, r.text
    b = r.json()
    assert b['urn'] == URN and b['dataVigenza'] == '20261128' and b['codiceRedaz'] == '23G00044'
    assert b['dataGU'] == '20230331'
    assert b['url'].endswith('!vig=') and len(b['sha256']) == 64
    assert b['title'] == 'Codice dei contratti pubblici di prova.'
    assert '#### Art. 1 – Principio del risultato' in b['markdown']


def test_atto_diverso_da_quello_chiesto(monkeypatch):
    # Normattiva risolve gli URN in modo largo: tipo o data sbagliati danno un altro atto.
    setup(monkeypatch, fake_download())
    for ref in ('urn:nir:stato:legge:2023-03-31;36', 'urn:nir:regione.abruzzo:legge:2020-06-08;14'):
        r = client.post('/fetch', json={'ref': ref})
        assert r.status_code == 404, (ref, r.text)


def test_data_anteriore_all_atto_senza_rete(monkeypatch):
    calls = []
    setup(monkeypatch, fake_download(calls))
    assert client.post('/fetch', json={'ref': URN, 'date': '2020-01-01'}).status_code == 422
    assert calls == []


def test_data_dal_permalink_e_originale(monkeypatch):
    calls = []
    setup(monkeypatch, fake_download(calls))
    ref = 'https://www.normattiva.it/uri-res/N2Ls?' + URN + '!vig=2025-01-01'
    assert client.post('/fetch', json={'ref': ref}).status_code == 200
    assert calls[-1].endswith('!vig=2025-01-01')
    assert client.post('/fetch', json={'ref': URN + '@originale'}).status_code == 400


def test_riferimento_non_valido_senza_rete(monkeypatch):
    calls = []
    setup(monkeypatch, fake_download(calls))
    assert client.post('/fetch', json={'ref': 'http://evil.example/x'}).status_code == 400
    assert client.post('/fetch', json={'ref': URN, 'date': '31/12/2025'}).status_code == 422
    assert calls == []


def test_normattiva_non_raggiungibile(monkeypatch):
    def boom(url, path):
        raise requests.ConnectionError('x')

    setup(monkeypatch, boom)
    assert client.post('/fetch', json={'ref': URN}).status_code == 502
    setup(monkeypatch, lambda url, path: None)
    assert client.post('/fetch', json={'ref': URN}).status_code == 502


def test_occupato(monkeypatch):
    setup(monkeypatch, fake_download())
    monkeypatch.setattr(source, 'LOCK_TIMEOUT', 0.1)
    source._lock.acquire()
    try:
        assert client.post('/fetch', json={'ref': URN}).status_code == 503
    finally:
        source._lock.release()


def test_richieste_serializzate(monkeypatch):
    active, peak = [0], [0]
    inner = fake_download()

    def slow(url, path):
        active[0] += 1
        peak[0] = max(peak[0], active[0])
        time.sleep(0.2)
        active[0] -= 1
        return inner(url, path)

    setup(monkeypatch, slow)
    ts = [threading.Thread(target=lambda: client.post('/fetch', json={'ref': URN})) for _ in range(3)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert peak[0] == 1


def test_file_temporanei_rimossi(monkeypatch):
    # La libreria scrive <xml>.debug.html se la risposta non è XML: tutto nella cartella temporanea.
    seen = []

    def download(url, path):
        seen.append(path)
        with open(path + '.debug.html', 'w') as f:
            f.write('<html>errore</html>')
        return None

    setup(monkeypatch, download)
    assert client.post('/fetch', json={'ref': URN}).status_code == 502
    import os
    assert seen and not os.path.exists(os.path.dirname(seen[0]))


def test_allegato_restituisce_atto_principale(monkeypatch):
    # Normattiva serve l'allegato (es. codice civile, ;262:2) dentro l'XML dell'atto che lo approva.
    setup(monkeypatch, fake_download())
    r = client.post('/fetch', json={'ref': URN + ':1'})
    assert r.status_code == 200, r.text
    assert r.json()['urn'] == URN
