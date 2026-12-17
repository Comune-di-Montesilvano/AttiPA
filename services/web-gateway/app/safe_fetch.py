"""Download di una pagina da un dominio ammesso, senza raggiungere la rete interna (SSRF).

Solo https sulla porta 443, nome risolto qui e connessione all'IP verificato (contro il DNS rebinding), ogni
redirect ricontrollato, limiti di dimensione e di tempo. Resolver e opener iniettabili per i test.
"""
import hashlib
import ipaddress
import socket
import threading
import time
from dataclasses import dataclass
from urllib.parse import urljoin, urlsplit

import urllib3

from app.domains import Pattern, host_allowed

MAX_BYTES = 20 * 1024 * 1024
TOTAL_TIMEOUT_S = 30.0
MAX_REDIRECTS = 5
ALLOWED_TYPES = {
    'text/html',
    'application/xhtml+xml',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.oasis.opendocument.text',
}
USER_AGENT = 'AttiPA/1.0'
HOST_INTERVAL_S = 1.0


class FetchError(Exception):
    pass


class Forbidden(FetchError):
    pass


class TooLarge(FetchError):
    pass


class Unsupported(FetchError):
    pass


class Upstream(FetchError):
    pass


class Timeout(FetchError):
    pass


@dataclass
class FetchResult:
    url_finale: str
    content_type: str
    dati: bytes
    sha256: str


def resolve(host: str) -> list[str]:
    return sorted({ai[4][0] for ai in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)})


class _Response:
    def __init__(self, r: urllib3.BaseHTTPResponse):
        self._r = r
        self.status = r.status
        self.headers = {k.lower(): v for k, v in r.headers.items()}

    def iter_chunks(self):
        yield from self._r.stream(64 * 1024)

    def close(self):
        self._r.release_conn()
        self._r.close()


def open_https(ip: str, host: str, target: str, timeout: float) -> _Response:
    """Connessione all'IP già verificato, con SNI e verifica del certificato sul nome."""
    pool = urllib3.HTTPSConnectionPool(
        ip, 443, server_hostname=host, assert_hostname=host, cert_reqs='CERT_REQUIRED',
        timeout=urllib3.Timeout(connect=min(timeout, 10.0), read=timeout), retries=False, maxsize=1,
    )
    r = pool.urlopen('GET', target, headers={'Host': host, 'User-Agent': USER_AGENT, 'Accept': '*/*'},
                     redirect=False, preload_content=False, assert_same_host=False)
    return _Response(r)


_host_locks: dict[str, threading.Lock] = {}
_host_last: dict[str, float] = {}
_registry = threading.Lock()


def _polite(host: str):
    """Una richiesta alla volta per host, almeno HOST_INTERVAL_S tra due."""
    with _registry:
        lock = _host_locks.setdefault(host, threading.Lock())
    return lock


def _public(ip: str) -> bool:
    a = ipaddress.ip_address(ip)
    if isinstance(a, ipaddress.IPv6Address) and a.ipv4_mapped:
        a = a.ipv4_mapped
    return a.is_global and not a.is_multicast


def fetch(url: str, patterns: list[Pattern], *, resolver=resolve, opener=open_https, clock=time.monotonic,
          max_bytes: int = MAX_BYTES, timeout_s: float = TOTAL_TIMEOUT_S) -> FetchResult:
    deadline = clock() + timeout_s
    current = url
    for _ in range(MAX_REDIRECTS + 1):
        parts = urlsplit(current)
        if parts.scheme != 'https':
            raise Forbidden('solo indirizzi https')
        if parts.username or parts.password or parts.port not in (None, 443):
            raise Forbidden('indirizzo con credenziali o porta non ammesso')
        host = (parts.hostname or '').rstrip('.')
        if not host_allowed(host, patterns):
            raise Forbidden('sito non ammesso dalle impostazioni')
        try:
            ips = resolver(host)
        except OSError as e:
            raise Upstream('nome del sito non risolto') from e
        if not ips or not all(_public(ip) for ip in ips):
            raise Forbidden('il sito risolve su un indirizzo non pubblico')
        target = (parts.path or '/') + (f'?{parts.query}' if parts.query else '')
        remaining = deadline - clock()
        if remaining <= 0:
            raise Timeout('tempo scaduto')
        lock = _polite(host)
        with lock:
            wait = _host_last.get(host, 0.0) + HOST_INTERVAL_S - time.monotonic()
            if wait > 0 and opener is open_https:
                time.sleep(min(wait, HOST_INTERVAL_S))
            try:
                resp = opener(ips[0], host, target, remaining)
            except urllib3.exceptions.TimeoutError as e:
                raise Timeout('tempo scaduto') from e
            except (urllib3.exceptions.HTTPError, OSError) as e:
                raise Upstream('sito non raggiungibile') from e
            finally:
                _host_last[host] = time.monotonic()
        try:
            if resp.status in (301, 302, 303, 307, 308):
                loc = resp.headers.get('location')
                if not loc:
                    raise Upstream(f'HTTP {resp.status} senza indirizzo')
                current = urljoin(current, loc)
                continue
            if resp.status >= 400:
                raise Upstream(f'HTTP {resp.status}')
            ctype = resp.headers.get('content-type', '').split(';')[0].strip().lower()
            if ctype not in ALLOWED_TYPES:
                raise Unsupported(f'tipo non ammesso: {ctype or "sconosciuto"}')
            length = resp.headers.get('content-length')
            if length and length.isdigit() and int(length) > max_bytes:
                raise TooLarge('documento oltre il limite di dimensione')
            buf = bytearray()
            for chunk in resp.iter_chunks():
                buf += chunk
                if len(buf) > max_bytes:
                    raise TooLarge('documento oltre il limite di dimensione')
                if clock() > deadline:
                    raise Timeout('tempo scaduto')
            data = bytes(buf)
            return FetchResult(current, ctype, data, hashlib.sha256(data).hexdigest())
        finally:
            resp.close()
    raise Forbidden('troppi redirect')
