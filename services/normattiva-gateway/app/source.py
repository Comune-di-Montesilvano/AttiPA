"""Testo vigente di una legge da Normattiva, in Markdown con i titoli della convenzione di AttiPA.

La libreria normattiva2md (MIT) scarica l'Akoma Ntoso (link `caricaAKN` del permalink, poi API
open data) e lo converte. Resta dietro questo modulo: se Normattiva cambia, si sostituisce qui.
Il testo di Normattiva non ha carattere di ufficialità: fa fede la Gazzetta Ufficiale.
"""
import hashlib
import re
import threading
import time

from normattiva2md import convert_url

PERMALINK = 'https://www.normattiva.it/uri-res/N2Ls?'
URN_RE = re.compile(r'^urn:nir:[a-z]+(\.[a-z]+)*:[a-z]+(\.[a-z]+)*:\d{4}-\d{2}-\d{2}(;[0-9]+[a-z]*)?$')
SUFFIX_RE = re.compile(r'(!vig=[0-9-]*|@originale|~art[0-9a-z]+)+$')
BAD_REF = "riferimento non valido: indicare l'URN Normattiva (urn:nir:…)"

SUFFIXES = 'bis|ter|quater|quinquies|sexies|septies|octies|novies|decies'
HEADING_RE = re.compile(r'^#{1,6}\s+(.*)$')
ARTICLE_RE = re.compile(
    r'^(?:Art\.|Articolo)\s*(\d+)\s*[-‐–]?\s*(' + SUFFIXES + r')?\b\.?\s*[-–—]?\s*(.*)$', re.I)
PART_RE = re.compile(r'^(Parte|Libro|Titolo|Capo)\b', re.I)

# Una richiesta alla volta e una pausa tra due richieste: Normattiva non è un servizio a consumo.
MIN_INTERVAL = 2.0
_lock = threading.Lock()
_last = [0.0]


class FetchError(Exception):
    pass


def parse_ref(ref):
    """URN canonico da un URN o dal permalink di Normattiva; ValueError altrimenti."""
    ref = ref.strip()
    if ref.startswith(PERMALINK):
        ref = ref[len(PERMALINK):]
    ref = SUFFIX_RE.sub('', ref)
    if not URN_RE.match(ref):
        raise ValueError(BAD_REF)
    return ref


def law_url(urn, date):
    return PERMALINK + urn + '!vig=' + (date or '')


def _strip_front_matter(md):
    if md.startswith('---\n'):
        end = md.find('\n---\n', 4)
        if end != -1:
            return md[end + 5:].lstrip('\n')
    return md


def relevel(md):
    """Titoli a `#` atto, `##` Parte/Libro/Titolo/Capo, `###` Sezione, `####` articolo."""
    out = []
    first = True
    for line in _strip_front_matter(md).split('\n'):
        m = HEADING_RE.match(line)
        if not m:
            out.append(line)
            continue
        text = m.group(1).strip()
        a = ARTICLE_RE.match(text)
        if first:
            out.append('# ' + text)
            first = False
        elif a:
            num = a.group(1) + ('-' + a.group(2).lower() if a.group(2) else '')
            title = a.group(3).strip()
            out.append('#### Art. ' + num + (' – ' + title if title else ''))
        elif PART_RE.match(text):
            out.append('## ' + text)
        else:
            out.append('### ' + text)
    return '\n'.join(out).strip() + '\n'


def _throttled(url):
    with _lock:
        wait = _last[0] + MIN_INTERVAL - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        try:
            return convert_url(url, quiet=True, no_notes=True)
        finally:
            _last[0] = time.monotonic()


def fetch(ref, date):
    """Testo vigente alla data (None = oggi) con metadati; FetchError se non disponibile."""
    urn = parse_ref(ref)
    url = law_url(urn, date)
    try:
        result = _throttled(url)
    except Exception as e:  # noqa: BLE001 - rete, URL rifiutato, XML non convertibile
        raise FetchError(type(e).__name__) from e
    if result is None or not result.markdown.strip():
        raise FetchError('conversione vuota')
    md = relevel(result.markdown)
    meta = result.metadata or {}
    title = result.title or next((l[2:] for l in md.split('\n') if l.startswith('# ')), '')
    return {
        'urn': urn,
        'url': url,
        'title': title,
        'markdown': md,
        'dataGU': meta.get('dataGU'),
        'codiceRedaz': meta.get('codiceRedaz'),
        'dataVigenza': meta.get('dataVigenza'),
        'sha256': hashlib.sha256(md.encode('utf-8')).hexdigest(),
    }
