import threading
import time

import requests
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


def test_health():
    assert client.get('/health').json() == {'status': 'ok'}


def test_fetch(monkeypatch):
    monkeypatch.setattr(source, 'convert_url', fake_convert)
    monkeypatch.setattr(source, 'MIN_INTERVAL', 0)
    r = client.post('/fetch', json={'ref': URN})
    assert r.status_code == 200, r.text
    b = r.json()
    assert b['urn'] == URN and b['dataVigenza'] == '20261128' and b['codiceRedaz'] == '23G00044'
    assert b['dataGU'] == '20230331'
    assert b['url'].endswith('!vig=') and len(b['sha256']) == 64
    assert b['title'] == 'Codice dei contratti pubblici di prova.'
    assert '#### Art. 1 – Principio del risultato' in b['markdown']


def test_riferimento_non_valido_senza_rete(monkeypatch):
    calls = []
    monkeypatch.setattr(source, 'convert_url', lambda *a, **k: calls.append(a))
    assert client.post('/fetch', json={'ref': 'http://evil.example/x'}).status_code == 400
    assert client.post('/fetch', json={'ref': URN, 'date': '31/12/2025'}).status_code == 422
    assert calls == []


def test_normattiva_non_raggiungibile(monkeypatch):
    monkeypatch.setattr(source, 'MIN_INTERVAL', 0)

    def boom(*a, **k):
        raise requests.ConnectionError('x')

    monkeypatch.setattr(source, 'convert_url', boom)
    assert client.post('/fetch', json={'ref': URN}).status_code == 502
    monkeypatch.setattr(source, 'convert_url', lambda *a, **k: None)
    assert client.post('/fetch', json={'ref': URN}).status_code == 502


def test_richieste_serializzate(monkeypatch):
    active, peak = [0], [0]

    def slow(url, **kw):
        active[0] += 1
        peak[0] = max(peak[0], active[0])
        time.sleep(0.2)
        active[0] -= 1
        return fake_convert(url)

    monkeypatch.setattr(source, 'convert_url', slow)
    monkeypatch.setattr(source, 'MIN_INTERVAL', 0)
    ts = [threading.Thread(target=lambda: client.post('/fetch', json={'ref': URN})) for _ in range(3)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert peak[0] == 1
