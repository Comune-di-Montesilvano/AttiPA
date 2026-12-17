import base64

from fastapi.testclient import TestClient

from app import main, safe_fetch, search

client = TestClient(main.app)


def test_health():
    assert client.get('/health').json() == {'status': 'ok'}


def test_schema_non_valido():
    assert client.post('/search', json={'parole': 'x', 'schemi': ['*.it']}).status_code == 400
    assert client.post('/fetch', json={'url': 'https://mef.gov.it/', 'schemi': ['*']}).status_code == 400


def test_search_ok(monkeypatch):
    monkeypatch.setattr(main.search, 'search', lambda parole, patterns, client=None: [{'url': 'https://mef.gov.it/', 'titolo': 'T', 'estratto': ''}])
    r = client.post('/search', json={'parole': 'x', 'schemi': ['*.gov.it']})
    assert r.status_code == 200 and r.json()['risultati'][0]['url'] == 'https://mef.gov.it/'


def test_search_giu(monkeypatch):
    def boom(*a, **k):
        raise search.SearchError('HTTP 500')
    monkeypatch.setattr(main.search, 'search', boom)
    assert client.post('/search', json={'parole': 'x', 'schemi': ['*.gov.it']}).status_code == 502


def test_fetch_ok(monkeypatch):
    res = safe_fetch.FetchResult('https://mef.gov.it/b', 'application/pdf', b'%PDF', 'abc')
    monkeypatch.setattr(main.safe_fetch, 'fetch', lambda url, patterns: res)
    body = client.post('/fetch', json={'url': 'https://mef.gov.it/', 'schemi': ['*.gov.it']}).json()
    assert body == {'url_finale': 'https://mef.gov.it/b', 'content_type': 'application/pdf', 'dati': base64.b64encode(b'%PDF').decode(), 'sha256': 'abc'}


def test_fetch_errori(monkeypatch):
    for exc, code in [(safe_fetch.Forbidden('no'), 400), (safe_fetch.TooLarge('big'), 413), (safe_fetch.Unsupported('png'), 415), (safe_fetch.Upstream('HTTP 404'), 502), (safe_fetch.Timeout('t'), 504)]:
        def raise_(url, patterns, exc=exc):
            raise exc
        monkeypatch.setattr(main.safe_fetch, 'fetch', raise_)
        r = client.post('/fetch', json={'url': 'https://mef.gov.it/', 'schemi': ['*.gov.it']})
        assert r.status_code == code, (exc, r.status_code)
