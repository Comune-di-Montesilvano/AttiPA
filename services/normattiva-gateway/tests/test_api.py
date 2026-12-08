import threading
import time

import requests
from fastapi.testclient import TestClient

from app import main, source

client = TestClient(main.app)
URN = 'urn:nir:stato:decreto.legislativo:2023-03-31;36'
FIXTURE = 'tests/fixtures/dlgs36.xml'
NAME = 'DECRETO LEGISLATIVO_20230331_36/2023-03-31_23G00044_VIGENZA_2026-11-28_V0.xml'


def fake_export(calls=None):
    def export(urn, date, *_):
        if calls is not None:
            calls.append((urn, date))
        with open(FIXTURE, 'rb') as src:
            return src.read(), NAME
    return export


def setup(monkeypatch, export):
    monkeypatch.setattr(source, '_export', export)
    monkeypatch.setattr(source, 'MIN_INTERVAL', 0)


def test_health():
    assert client.get('/health').json() == {'status': 'ok'}


def test_fetch(monkeypatch):
    setup(monkeypatch, fake_export())
    r = client.post('/fetch', json={'ref': URN})
    assert r.status_code == 200, r.text
    b = r.json()
    assert b['urn'] == URN and b['codiceRedaz'] == '23G00044'
    assert b['dataGU'] == '20230331'
    assert b['url'].endswith('!vig=') and len(b['sha256']) == 64
    assert b['title'] == 'Codice dei contratti pubblici di prova.'
    assert '#### Art. 1 – Principio del risultato' in b['markdown']


def test_data_dell_xml_prima_di_quella_del_nome(monkeypatch):
    setup(monkeypatch, fake_export())
    real = source.convert_xml

    def convert(path, **kw):
        r = real(path, **kw)
        r.metadata = dict(r.metadata or {}, dataVigenza='20250101', urn_nir=URN)
        return r

    monkeypatch.setattr(source, 'convert_xml', convert)
    assert client.post('/fetch', json={'ref': URN}).json()['dataVigenza'] == '20250101'


def test_vigente_senza_data_nell_xml_nessuna_data(monkeypatch):
    # Nell'export vigente il nome del file porta il giorno della richiesta, non l'inizio della versione.
    setup(monkeypatch, fake_export())
    assert client.post('/fetch', json={'ref': URN}).json()['dataVigenza'] is None
    with_date = client.post('/fetch', json={'ref': URN, 'date': '2026-11-28'}).json()
    assert with_date['dataVigenza'] == '20261128'


def test_atto_diverso_da_quello_chiesto(monkeypatch):
    # L'XML deve essere dell'atto chiesto, anche se l'API lo ha trovato.
    setup(monkeypatch, fake_export())
    for ref in ('urn:nir:stato:legge:2023-03-31;36', 'urn:nir:regione.abruzzo:legge:2020-06-08;14'):
        r = client.post('/fetch', json={'ref': ref})
        assert r.status_code == 404, (ref, r.text)


def test_atto_non_trovato_dall_api(monkeypatch):
    def export(urn, date, *_):
        raise source.NotFound('atto non trovato')

    setup(monkeypatch, export)
    assert client.post('/fetch', json={'ref': URN}).status_code == 404


def test_data_anteriore_all_atto_senza_rete(monkeypatch):
    calls = []
    setup(monkeypatch, fake_export(calls))
    assert client.post('/fetch', json={'ref': URN, 'date': '2020-01-01'}).status_code == 422
    assert calls == []


def test_data_dal_permalink_e_originale(monkeypatch):
    calls = []
    setup(monkeypatch, fake_export(calls))
    ref = 'https://www.normattiva.it/uri-res/N2Ls?' + URN + '!vig=2025-01-01'
    assert client.post('/fetch', json={'ref': ref}).status_code == 200
    assert calls[-1] == (URN, '2025-01-01')
    assert client.post('/fetch', json={'ref': URN + '@originale'}).status_code == 400


def test_riferimento_non_valido_senza_rete(monkeypatch):
    calls = []
    setup(monkeypatch, fake_export(calls))
    assert client.post('/fetch', json={'ref': 'http://evil.example/x'}).status_code == 400
    assert client.post('/fetch', json={'ref': URN, 'date': '31/12/2025'}).status_code == 422
    assert calls == []


def test_normattiva_non_raggiungibile(monkeypatch):
    def boom(urn, date, *_):
        raise requests.ConnectionError('x')

    setup(monkeypatch, boom)
    assert client.post('/fetch', json={'ref': URN}).status_code == 502

    def fail(urn, date, *_):
        raise source.FetchError('stato 4')

    setup(monkeypatch, fail)
    assert client.post('/fetch', json={'ref': URN}).status_code == 502
    setup(monkeypatch, lambda urn, date, *_: (b'non xml', NAME))
    assert client.post('/fetch', json={'ref': URN}).status_code == 502


def test_errore_normattiva_dice_il_passo(monkeypatch):
    def fail(urn, date, *_):
        raise source.FetchError('dettaglio atto: HTTP 500')

    setup(monkeypatch, fail)
    r = client.post('/fetch', json={'ref': URN})
    assert r.status_code == 502
    assert r.json()['detail'] == 'download da Normattiva non riuscito: dettaglio atto: HTTP 500'


def test_errore_ricerca_dice_il_passo(monkeypatch):
    def fail(body):
        raise source.FetchError('/ricerca/avanzata: HTTP 500')

    monkeypatch.setattr(source, '_search', fail)
    r = client.post('/resolve', json={'tipo': 'legge', 'anno': 2006, 'numero': '296'})
    assert r.status_code == 502
    assert r.json()['detail'] == 'ricerca su Normattiva non riuscita: /ricerca/avanzata: HTTP 500'


def test_occupato(monkeypatch):
    setup(monkeypatch, fake_export())
    monkeypatch.setattr(source, 'LOCK_TIMEOUT', 0.1)
    source._lock.acquire()
    try:
        assert client.post('/fetch', json={'ref': URN}).status_code == 503
    finally:
        source._lock.release()


def test_attesa_del_lock_entro_il_tempo_totale(monkeypatch):
    # Il tempo totale comprende l'attesa del lock: il backend smette di aspettare a 180 s.
    setup(monkeypatch, fake_export())
    monkeypatch.setattr(source, 'LOCK_TIMEOUT', 60)
    monkeypatch.setattr(source, 'TOTAL_DEADLINE', 0.2)
    source._lock.acquire()
    try:
        t = time.monotonic()
        assert client.post('/fetch', json={'ref': URN}).status_code == 503
        assert time.monotonic() - t < 5
    finally:
        source._lock.release()


def test_richieste_serializzate(monkeypatch):
    active, peak = [0], [0]
    inner = fake_export()

    def slow(urn, date, *_):
        active[0] += 1
        peak[0] = max(peak[0], active[0])
        time.sleep(0.2)
        active[0] -= 1
        return inner(urn, date)

    setup(monkeypatch, slow)
    ts = [threading.Thread(target=lambda: client.post('/fetch', json={'ref': URN})) for _ in range(3)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert peak[0] == 1


def test_allegato_restituisce_atto_principale(monkeypatch):
    # L'allegato (es. codice civile, ;262:2) è dentro l'XML dell'atto che lo approva.
    setup(monkeypatch, fake_export())
    r = client.post('/fetch', json={'ref': URN + ':1'})
    assert r.status_code == 200, r.text
    assert r.json()['urn'] == URN


def test_resolve_corpo_vuoto_400():
    r = client.post('/resolve', json={})
    assert r.status_code == 400, r.text


def test_resolve_ok(monkeypatch):
    monkeypatch.setattr(source, 'resolve', lambda **kw: [{'urn': 'u', 'estremi': 'e', 'titolo': 't', 'codiceRedaz': 'c', 'dataGU': 'd', 'vigente': True}])
    r = client.post('/resolve', json={'anno': 1990, 'numero': '241'})
    assert r.status_code == 200 and r.json()['candidati'][0]['urn'] == 'u'


def test_updated_intervallo_troppo_lungo_422():
    r = client.post('/updated', json={'dal': '2025-01-01', 'al': '2026-06-01'})
    assert r.status_code == 422, r.text
