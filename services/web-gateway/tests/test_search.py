import pytest

from app import search
from app.domains import parse_pattern

PATTERNS = [parse_pattern('*.gov.it'), parse_pattern('docs.italia.it')]


class FakeClient:
    def __init__(self, status=200, results=None):
        self.status = status
        self.results = results or []
        self.params = None

    def get_json(self, params, timeout):
        self.params = params
        if self.status != 200:
            raise search.SearchError(f'HTTP {self.status}')
        return {'results': self.results}


def test_query_con_site():
    c = FakeClient()
    search.search('linee guida pagoPA', PATTERNS, client=c)
    assert c.params['q'] == 'linee guida pagoPA (site:gov.it OR site:docs.italia.it)'
    assert c.params['format'] == 'json'


def test_risultati_filtrati():
    c = FakeClient(results=[
        {'url': 'https://www.agid.gov.it/a', 'title': 'A', 'content': 'testo a'},
        {'url': 'https://esempio.com/b', 'title': 'B', 'content': 'b'},
        {'url': 'http://mef.gov.it/c', 'title': 'C', 'content': 'c'},
        {'url': 'https://docs.italia.it/d', 'title': 'D'},
        {'url': 'https://www.agid.gov.it/a', 'title': 'A doppio', 'content': ''},
    ])
    out = search.search('x', PATTERNS, client=c)
    assert out == [
        {'url': 'https://www.agid.gov.it/a', 'titolo': 'A', 'estratto': 'testo a'},
        {'url': 'https://docs.italia.it/d', 'titolo': 'D', 'estratto': ''},
    ]


def test_al_piu_dieci():
    c = FakeClient(results=[{'url': f'https://mef.gov.it/{i}', 'title': str(i), 'content': ''} for i in range(15)])
    assert len(search.search('x', PATTERNS, client=c)) == 10


def test_searxng_giu():
    with pytest.raises(search.SearchError):
        search.search('x', PATTERNS, client=FakeClient(status=500))
