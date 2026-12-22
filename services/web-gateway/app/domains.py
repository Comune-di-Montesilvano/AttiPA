"""Schemi dei domini ammessi: «dominio.tld» (solo quel host) o «*.dominio.tld» (sottodomini e dominio stesso).

Stesse regole di `normalizeWebSchema` in shared-types: il gateway ricontrolla perché l'elenco gli arriva via rete.
"""
import ipaddress
import re
from dataclasses import dataclass

_LABEL = re.compile(r'^(?!-)[a-z0-9-]{1,63}(?<!-)$')


@dataclass(frozen=True)
class Pattern:
    domain: str
    wildcard: bool


def _is_ip(name: str) -> bool:
    try:
        ipaddress.ip_address(name)
    except ValueError:
        return False
    return True


def _idna(name: str) -> str:
    try:
        return name.encode('idna').decode('ascii')
    except UnicodeError as e:
        raise ValueError(f'dominio non valido: {name}') from e


def parse_pattern(raw: str) -> Pattern:
    s = (raw or '').strip().lower().rstrip('.')
    wildcard = s.startswith('*.')
    name = s[2:] if wildcard else s
    if not name or any(c in name for c in '*/:@ '):
        raise ValueError(f'schema non valido: «{raw}» (usare dominio.tld o *.dominio.tld)')
    if _is_ip(name):
        raise ValueError(f'schema non valido: «{raw}» (indirizzo IP)')
    name = _idna(name)
    labels = name.split('.')
    if len(labels) < 2 or not all(_LABEL.match(x) for x in labels):
        raise ValueError(f'schema non valido: «{raw}» (serve almeno dominio.tld)')
    if name == 'localhost' or labels[-1] == 'localhost':
        raise ValueError(f'schema non valido: «{raw}»')
    return Pattern(name, wildcard)


def _host(host: str) -> str:
    return _idna(host.strip().lower().rstrip('.')) if host else ''


def host_allowed(host: str, patterns: list[Pattern]) -> bool:
    try:
        h = _host(host)
    except ValueError:
        return False
    return any(h == p.domain or (p.wildcard and h.endswith('.' + p.domain)) for p in patterns)


def site_filters(patterns: list[Pattern]) -> list[str]:
    return [p.domain for p in patterns]
