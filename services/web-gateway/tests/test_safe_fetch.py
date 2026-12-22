import hashlib

import pytest

from app import safe_fetch
from app.domains import parse_pattern

PATTERNS = [parse_pattern('*.gov.it'), parse_pattern('docs.italia.it')]


class FakeResponse:
    def __init__(self, status=200, headers=None, body=b'', chunk=1024):
        self.status = status
        self.headers = {k.lower(): v for k, v in (headers or {}).items()}
        self._body = body
        self._chunk = chunk
        self.read_bytes = 0
        self.closed = False

    def iter_chunks(self):
        for i in range(0, len(self._body), self._chunk):
            part = self._body[i:i + self._chunk]
            self.read_bytes += len(part)
            yield part

    def close(self):
        self.closed = True


class FakeNet:
    """Resolver e opener finti: registra le connessioni (ip, host, path)."""

    def __init__(self, dns, pages):
        self.dns = dns
        self.pages = pages
        self.calls = []

    def resolve(self, host):
        return self.dns[host]

    def open(self, ip, host, target, timeout):
        self.calls.append((ip, host, target))
        return self.pages[(host, target)]()


def run(net, url, **kw):
    return safe_fetch.fetch(url, PATTERNS, resolver=net.resolve, opener=net.open, **kw)


def test_ok_pdf():
    body = b'%PDF-1.7 test'
    net = FakeNet({'www.agid.gov.it': ['93.62.1.1']}, {('www.agid.gov.it', '/lg.pdf?x=1'): lambda: FakeResponse(200, {'Content-Type': 'application/pdf'}, body)})
    r = run(net, 'https://www.agid.gov.it/lg.pdf?x=1')
    assert r.url_finale == 'https://www.agid.gov.it/lg.pdf?x=1'
    assert r.content_type == 'application/pdf'
    assert r.dati == body
    assert r.sha256 == hashlib.sha256(body).hexdigest()


def test_connessione_all_ip_verificato():
    net = FakeNet({'mef.gov.it': ['93.62.1.2']}, {('mef.gov.it', '/'): lambda: FakeResponse(200, {'Content-Type': 'text/html; charset=utf-8'}, b'<p>x</p>')})
    run(net, 'https://mef.gov.it')
    assert net.calls == [('93.62.1.2', 'mef.gov.it', '/')]


def test_http_rifiutato():
    with pytest.raises(safe_fetch.Forbidden):
        run(FakeNet({}, {}), 'http://mef.gov.it/')


def test_host_fuori_elenco():
    with pytest.raises(safe_fetch.Forbidden):
        run(FakeNet({}, {}), 'https://esempio.com/')


def test_credenziali_o_porta_rifiutate():
    for url in ('https://u:p@mef.gov.it/', 'https://mef.gov.it:8443/'):
        with pytest.raises(safe_fetch.Forbidden):
            run(FakeNet({}, {}), url)


@pytest.mark.parametrize('ip', ['10.0.0.5', '127.0.0.1', '169.254.1.1', 'fd00::1', '::ffff:10.0.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0'])
def test_ip_privato(ip):
    net = FakeNet({'mef.gov.it': ['93.62.1.2', ip]}, {})
    with pytest.raises(safe_fetch.Forbidden):
        run(net, 'https://mef.gov.it/')
    assert net.calls == []


def test_redirect_fuori_elenco():
    net = FakeNet(
        {'mef.gov.it': ['93.62.1.2'], 'esempio.com': ['93.62.9.9']},
        {('mef.gov.it', '/a'): lambda: FakeResponse(302, {'Location': 'https://esempio.com/b'})},
    )
    with pytest.raises(safe_fetch.Forbidden):
        run(net, 'https://mef.gov.it/a')
    assert [c[1] for c in net.calls] == ['mef.gov.it']


def test_redirect_ip_privato():
    net = FakeNet(
        {'mef.gov.it': ['93.62.1.2'], 'interno.gov.it': ['10.1.1.1']},
        {('mef.gov.it', '/a'): lambda: FakeResponse(301, {'Location': 'https://interno.gov.it/b'})},
    )
    with pytest.raises(safe_fetch.Forbidden):
        run(net, 'https://mef.gov.it/a')
    assert [c[1] for c in net.calls] == ['mef.gov.it']


def test_redirect_relativo_seguito():
    net = FakeNet(
        {'mef.gov.it': ['93.62.1.2']},
        {
            ('mef.gov.it', '/a'): lambda: FakeResponse(302, {'Location': '/b'}),
            ('mef.gov.it', '/b'): lambda: FakeResponse(200, {'Content-Type': 'text/html'}, b'ok'),
        },
    )
    assert run(net, 'https://mef.gov.it/a').url_finale == 'https://mef.gov.it/b'


def test_troppi_redirect():
    pages = {('mef.gov.it', f'/{i}'): (lambda i=i: FakeResponse(302, {'Location': f'/{i + 1}'})) for i in range(10)}
    with pytest.raises(safe_fetch.Forbidden, match='redirect'):
        run(FakeNet({'mef.gov.it': ['93.62.1.2']}, pages), 'https://mef.gov.it/0')


def test_troppo_grande():
    resp = FakeResponse(200, {'Content-Type': 'application/pdf'}, b'x' * 3000, chunk=100)
    net = FakeNet({'mef.gov.it': ['93.62.1.2']}, {('mef.gov.it', '/'): lambda: resp})
    with pytest.raises(safe_fetch.TooLarge):
        run(net, 'https://mef.gov.it/', max_bytes=1000)
    assert resp.read_bytes <= 1100
    assert resp.closed


def test_content_length_troppo_grande_senza_leggere():
    resp = FakeResponse(200, {'Content-Type': 'application/pdf', 'Content-Length': '5000'}, b'x' * 10)
    net = FakeNet({'mef.gov.it': ['93.62.1.2']}, {('mef.gov.it', '/'): lambda: resp})
    with pytest.raises(safe_fetch.TooLarge):
        run(net, 'https://mef.gov.it/', max_bytes=1000)
    assert resp.read_bytes == 0


def test_tipo_non_ammesso():
    net = FakeNet({'mef.gov.it': ['93.62.1.2']}, {('mef.gov.it', '/'): lambda: FakeResponse(200, {'Content-Type': 'image/png'}, b'x')})
    with pytest.raises(safe_fetch.Unsupported):
        run(net, 'https://mef.gov.it/')


def test_http_errore():
    net = FakeNet({'mef.gov.it': ['93.62.1.2']}, {('mef.gov.it', '/'): lambda: FakeResponse(404, {'Content-Type': 'text/html'}, b'')})
    with pytest.raises(safe_fetch.Upstream, match='HTTP 404'):
        run(net, 'https://mef.gov.it/')


def test_tempo_scaduto():
    clock = iter([0.0, 0.0, 31.0, 31.0, 31.0])
    net = FakeNet({'mef.gov.it': ['93.62.1.2']}, {('mef.gov.it', '/'): lambda: FakeResponse(200, {'Content-Type': 'text/html'}, b'x' * 300, chunk=100)})
    with pytest.raises(safe_fetch.Timeout):
        run(net, 'https://mef.gov.it/', clock=lambda: next(clock))
