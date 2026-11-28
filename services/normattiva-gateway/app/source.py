"""Testo vigente di una legge da Normattiva, in Markdown con i titoli della convenzione di AttiPA.

La libreria normattiva2md (MIT) legge il permalink, scarica l'Akoma Ntoso dal link `caricaAKN`
e lo converte. Resta dietro questo modulo: se Normattiva cambia, si sostituisce qui.
Il fallback open data della libreria non si usa: cerca per numero e anno (può restituire un altro
atto) e il polling può durare minuti. Normattiva risolve gli URN in modo largo (tipo o data
sbagliati danno comunque un atto): l'URN dell'XML scaricato deve coincidere con quello chiesto.
Il testo di Normattiva non ha carattere di ufficialità: fa fede la Gazzetta Ufficiale.
"""
import hashlib
import os
import re
import tempfile
import threading
import time

from normattiva2md import convert_xml
from normattiva2md.normattiva_api import download_akoma_ntoso, extract_params_from_normattiva_url

PERMALINK = 'https://www.normattiva.it/uri-res/N2Ls?'
# Permalink accettati in ingresso (anche senza www); si scrive sempre PERMALINK.
PERMALINKS = (PERMALINK, 'https://normattiva.it/uri-res/N2Ls?')
URN_RE = re.compile(r'^urn:nir:[a-z]+(\.[a-z]+)*:[a-z]+(\.[a-z]+)*:(?P<date>\d{4}-\d{2}-\d{2})(;[0-9]+[a-z]*(:[0-9]+)?)?$')
VIG_RE = re.compile(r'!vig=(\d{4}-\d{2}-\d{2})?')
BAD_REF = "riferimento non valido: indicare l'URN Normattiva (urn:nir:…)"

SUFFIXES = ('bis|ter|quater|quinquies|sexies|septies|octies|novies|decies|undecies|duodecies|terdecies|'
            'quaterdecies|quinquiesdecies|sexiesdecies|septiesdecies|octiesdecies|noviesdecies|vicies')
HEADING_RE = re.compile(r'^#{1,6}\s+(.*)$')
ARTICLE_RE = re.compile(
    r'^(?:Art\.|Articolo)\s*(\d+|unico)\s*[-‐–]?\s*(' + SUFFIXES + r')?\b((?:\.\d+)*)\.?\s*[-–—]?\s*(.*)$', re.I)
PART_RE = re.compile(r'^(Parte|Libro|Titolo|Capo)\b', re.I)

# Una richiesta alla volta e una pausa tra due richieste: Normattiva non è un servizio a consumo.
# Ogni richiesta HTTP della libreria ha il suo timeout (30 s): un fetch dura al massimo ~1 minuto.
MIN_INTERVAL = 2.0
LOCK_TIMEOUT = 90.0
_lock = threading.Lock()
_last = [0.0]


class FetchError(Exception):
    """Normattiva non raggiungibile o XML non convertibile (502)."""


class NotFound(Exception):
    """Normattiva ha restituito un atto diverso da quello chiesto (404)."""


class DateError(Exception):
    """Data di vigenza anteriore alla data dell'atto (422)."""


class Busy(Exception):
    """Un altro download in corso da troppo tempo (503)."""


def parse_ref(ref):
    """URN canonico da un URN o dal permalink di Normattiva; ValueError altrimenti."""
    # URN in minuscolo (Normattiva li scrive così); `;262:2` = allegato (es. codice civile).
    ref = ref.strip().lower()
    for prefix in PERMALINKS:
        if ref.startswith(prefix.lower()):
            ref = ref[len(prefix):]
            break
    if '@originale' in ref:
        raise ValueError('testo originale non supportato: indicare la data di vigenza')
    # Suffissi `!vig=…`, `~art…` tolti tagliando al primo `!` o `~` (assenti negli URN): un taglio
    # lineare, non una regex con ripetizioni annidate (CodeQL py/polynomial-redos).
    ref = ref.split('!', 1)[0].split('~', 1)[0]
    if not URN_RE.match(ref):
        raise ValueError(BAD_REF)
    return ref


def ref_date(ref):
    """Data `!vig=AAAA-MM-GG` del permalink, se presente."""
    m = VIG_RE.search(ref)
    return m.group(1) if m and m.group(1) else None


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
            num = a.group(1).lower() + ('-' + a.group(2).lower() if a.group(2) else '') + a.group(3)
            title = a.group(4).strip()
            out.append('#### Art. ' + num + (' – ' + title if title else ''))
        elif PART_RE.match(text):
            out.append('## ' + text)
        else:
            out.append('### ' + text)
    return '\n'.join(out).strip() + '\n'


def _download(url, path):
    """Scarica l'Akoma Ntoso in path; parametri caricaAKN (dataGU, codiceRedaz, dataVigenza) o None."""
    params, session = extract_params_from_normattiva_url(url, quiet=True)
    if not params:
        return None
    return params if download_akoma_ntoso(params, path, session, quiet=True) else None


def _throttled(url, path):
    if not _lock.acquire(timeout=LOCK_TIMEOUT):
        raise Busy()
    try:
        wait = _last[0] + MIN_INTERVAL - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        return _download(url, path)
    finally:
        _last[0] = time.monotonic()
        _lock.release()


def fetch(ref, date):
    """Testo vigente alla data (None = oggi o `!vig=` del permalink) con metadati."""
    urn = parse_ref(ref)
    date = date or ref_date(ref)
    if date and date < URN_RE.match(urn).group('date'):
        raise DateError("data di vigenza anteriore alla data dell'atto")
    url = law_url(urn, date)
    with tempfile.TemporaryDirectory() as work:
        path = os.path.join(work, 'atto.xml')
        try:
            params = _throttled(url, path)
            result = convert_xml(path, quiet=True, no_notes=True, metadata=params) if params else None
        except Busy:
            raise
        except Exception as e:  # noqa: BLE001 - rete, pagina senza link caricaAKN, XML non convertibile
            raise FetchError(type(e).__name__) from e
    if result is None or not result.markdown.strip():
        raise FetchError('download o conversione non riusciti')
    meta = result.metadata or {}
    real = (meta.get('urn_nir') or '').strip().lower()
    # Un allegato (`;262:2`, codice civile) arriva dentro l'XML dell'atto che lo approva: si restituisce
    # l'URN di quell'atto, così lo stesso testo non si importa due volte.
    if not real or (real != urn and not urn.startswith(real + ':')):
        raise NotFound(real or 'URN assente')
    urn = real
    md = relevel(result.markdown)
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
