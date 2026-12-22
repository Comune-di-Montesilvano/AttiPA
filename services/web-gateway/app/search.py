"""Ricerca tramite SearXNG ristretta ai domini ammessi; ogni risultato rifiltrato (SearXNG e motori non fidati)."""
import os

import urllib3

from app.domains import Pattern, host_allowed, site_filters

MAX_RESULTS = 10
SEARCH_TIMEOUT_S = 20.0


class SearchError(Exception):
    pass


class SearxClient:
    def __init__(self, base: str | None = None):
        self.base = (base or os.environ.get('SEARXNG_URL', 'http://searxng:8080')).rstrip('/')
        self.http = urllib3.PoolManager(retries=False)

    def get_json(self, params: dict, timeout: float) -> dict:
        try:
            r = self.http.request('GET', f'{self.base}/search', fields=params, timeout=timeout,
                                  headers={'Accept': 'application/json'})
        except urllib3.exceptions.HTTPError as e:
            raise SearchError('motore di ricerca non raggiungibile') from e
        if r.status != 200:
            raise SearchError(f'HTTP {r.status}')
        try:
            return r.json()
        except ValueError as e:
            raise SearchError('risposta non valida') from e


_default: SearxClient | None = None


def search(parole: str, patterns: list[Pattern], client=None) -> list[dict]:
    global _default
    if client is None:
        _default = _default or SearxClient()
        client = _default
    sites = ' OR '.join(f'site:{d}' for d in site_filters(patterns))
    data = client.get_json({'q': f'{parole} ({sites})', 'format': 'json', 'language': 'it'}, SEARCH_TIMEOUT_S)
    out: list[dict] = []
    seen: set[str] = set()
    for r in data.get('results', []):
        url = str(r.get('url') or '')
        if not url.startswith('https://') or url in seen:
            continue
        from urllib.parse import urlsplit
        if not host_allowed(urlsplit(url).hostname or '', patterns):
            continue
        seen.add(url)
        out.append({'url': url, 'titolo': str(r.get('title') or ''), 'estratto': str(r.get('content') or '')})
        if len(out) >= MAX_RESULTS:
            break
    return out
