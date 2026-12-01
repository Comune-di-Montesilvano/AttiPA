"""Testo vigente di una legge da Normattiva, in Markdown con i titoli della convenzione di AttiPA.

L'Akoma Ntoso arriva dalle API Open Data di Normattiva (IPZS, licenza CC BY 4.0 dal 01/01/2026,
specifica `https://dati.normattiva.it/assets/come_fare_per/API_Normattiva_OpenData.pdf`):
`dettaglio-atto-urn` risolve l'URN (tipo, data e numero devono coincidere), poi un export asincrono
in AKN dell'atto (`nuova-ricerca` → `conferma-ricerca` → `check-status` → ZIP). Il `dataVigenza`
dell'export non sceglie la versione: per una data passata si chiede il multivigente e si prende la
versione giusta dal nome del file. normattiva2md (MIT) serve solo a convertire l'XML in Markdown.
L'URN dell'XML deve comunque coincidere con quello chiesto.
Il testo di Normattiva non ha carattere di ufficialità: fa fede la Gazzetta Ufficiale.
"""
import datetime
import hashlib
import io
import os
import re
import tempfile
import threading
import time
import xml.etree.ElementTree as ET  # noqa: S405 - XML dell'API ufficiale, entità esterne non risolte
import zipfile
from zoneinfo import ZoneInfo

import requests
from normattiva2md import convert_xml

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

API_BASE = 'https://api.normattiva.it/t/normattiva.api/bff-opendata/v1/api/v1'
DOWNLOAD_PREFIX = API_BASE + '/collections/download/'
TOKEN_RE = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
# <cartella>/<dataGU>_<codice redazionale>_(ORIGINALE|VIGENZA_<data>)_V<n>.xml
FILE_RE = re.compile(
    r'^[^/]+/(\d{4})-(\d{2})-(\d{2})_([0-9A-Z]+)_(?:ORIGINALE|VIGENZA_(\d{4}-\d{2}-\d{2}))_V(\d+)\.xml$')
TZ = ZoneInfo('Europe/Rome')

# Una richiesta alla volta e una pausa tra due richieste: Normattiva non è un servizio a consumo.
# Un fetch intero (attesa del lock compresa) si ferma a TOTAL_DEADLINE, sotto il timeout del backend
# (180 s): ogni chiamata HTTP ha come timeout il minimo tra il suo e il tempo rimasto.
MIN_INTERVAL = 2.0
LOCK_TIMEOUT = 90.0
HTTP_TIMEOUT = 30
DOWNLOAD_TIMEOUT = 60
TOTAL_DEADLINE = 150.0
POLL_INTERVAL = 2.0
# ZIP multivigente del D.Lgs. 36/2023 (20 versioni): 10 MB; XML vigente del codice civile: 1,8 MB.
MAX_ZIP = 100 * 1024 * 1024
MAX_XML = 50 * 1024 * 1024
_lock = threading.Lock()
_last = [0.0]


class FetchError(Exception):
    """Normattiva non raggiungibile, export non riuscito o XML non convertibile (502)."""


class NotFound(Exception):
    """Atto non trovato su Normattiva o XML di un atto diverso da quello chiesto (404)."""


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


ATTACHMENTS_TAG_RE = re.compile(rb'<(/?)(?:\w+:)?attachments\b[^>]*?(/?)>')
ANNEX_RE = re.compile(r'Allegato\s+([IVX]+)[.\s]\s*(\d+(?:\.\d+)?)(?:\s*[-‐–]?\s*(' + SUFFIXES + r'))?\b', re.I)
ANNEX_ART_RE = re.compile(r'\bart\.?\s*(\d+)(?:\s*[-‐–]?\s*(' + SUFFIXES + r'))?\b', re.I)
OTHER_ANNEX_RE = re.compile(
    r'^\s*(?:Allegat[oi]\b\s*[-‐–]?\s*)?(.*?)\s*(?:-\s*art\.?\s*(\d[\w./]*(?:\s+[a-z][\w.]*)?)\s*)?$', re.I | re.S
)


def strip_attachments(xml):
    """XML dell'atto senza gli allegati (normattiva2md li appiattisce in un'unica riga), blocchi annidati compresi."""
    out, depth, start, pos = [], 0, 0, 0
    for m in ATTACHMENTS_TAG_RE.finditer(xml):
        closing, empty = m.group(1), m.group(2)
        if not closing:
            if depth == 0:
                start = m.start()
            if not empty:
                depth += 1
            elif depth == 0:
                out.append(xml[pos:start])
                pos = m.end()
        elif depth > 0:
            depth -= 1
            if depth == 0:
                out.append(xml[pos:start])
                pos = m.end()
    out.append(xml[pos:])
    return b''.join(out)


def other_label(name):
    """Nome fuori schema («Allegato XV», «Allegato 4/2-art. 3», «CODICE CIVILE-art. 1»): (etichetta, articolo)."""
    m = OTHER_ANNEX_RE.match(name or '')
    label = ' '.join(m.group(1).split()) if m else ''
    label = label or ' '.join((name or '').split()) or '?'
    # «314/2», «2409 duodecies.1» → «2409-duodecies.1», «2545 sexdecies» → «2545-sexdecies».
    art = re.sub(r'\s+', '-', m.group(2).lower()) if m and m.group(2) else None
    return label, art


def attachment_label(name):
    """Dal nome del `<doc>` di un allegato: (etichetta, articolo, altro titolo), es. «I.1», «2-bis», «Tabella A»."""
    found = list(ANNEX_RE.finditer(name or ''))
    if not found:
        return None, None, None
    m = found[-1]
    label = m.group(1).upper() + '.' + m.group(2) + ('-' + m.group(3).lower() if m.group(3) else '')
    rest = name[m.end():].strip(' -‐–')
    a = ANNEX_ART_RE.search(rest)
    if a:
        return label, a.group(1) + ('-' + a.group(2).lower() if a.group(2) else ''), None
    return label, None, rest or None


def _local(tag):
    return tag.rsplit('}', 1)[-1] if isinstance(tag, str) else ''


def _doc_text(doc):
    """Testo dei `<p>` del corpo di un allegato: righe conservate, paragrafi separati da una riga vuota."""
    body = next((e for e in doc.iter() if _local(e.tag) == 'mainBody'), None)
    if body is None:
        return ''
    out = []
    for p in body.iter():
        if _local(p.tag) != 'p':
            continue
        blank = True
        for line in ''.join(p.itertext()).split('\n'):
            line = ' '.join(line.split())
            if line:
                out.append(line)
                blank = False
            elif not blank:
                out.append('')
                blank = True
        if out and out[-1] != '':
            out.append('')
    return '\n'.join(out).strip()


def _index_titles(text):
    """Titoli dall'indice degli allegati: riga «Allegato X» seguita dal titolo."""
    titles = {}
    lines = [l for l in text.split('\n') if l.strip()]
    for i, line in enumerate(lines[:-1]):
        label, art, other = attachment_label(line)
        if label and not art and not other and line.strip().lower().startswith('allegato'):
            titles.setdefault(label, lines[i + 1].strip().rstrip('.'))
    return titles


def render_attachments(xml):
    """Allegati in Markdown: `## Allegato X – titolo`, `#### Art. N` per articolo, `### Tabella …` per il resto."""
    root = ET.fromstring(xml)
    docs = [e for att in root.iter() if _local(att.tag) == 'attachment' for e in att if _local(e.tag) == 'doc']
    titles = {}
    items = []
    for doc in docs:
        name = doc.get('name') or ''
        text = _doc_text(doc)
        label, art, other = attachment_label(name)
        if label is None:
            if 'indice' in name.lower() and not ANNEX_ART_RE.search(name):
                titles.update(_index_titles(text))
                continue
            # Mai scartare: nomi fuori schema e codici approvati dall'atto (codice civile) restano allegati.
            label, art = other_label(name)
        items.append((label, art, other, text))
    out = []
    current = None
    for label, art, other, text in items:
        if label != current:
            title = titles.get(label)
            out.append('## Allegato ' + label + (' – ' + title if title else ''))
            current = label
        if art:
            out.append('#### Art. ' + art)
        elif other:
            out.append('### ' + other)
        if text:
            out.append(text)
    return '\n\n'.join(out).strip() + '\n' if out else ''


def api_urn(urn):
    """URN da chiedere all'API: un allegato (`;262:2`) sta nell'XML dell'atto che lo approva (`;262`)."""
    head, sep, tail = urn.partition(';')
    return head + sep + tail.split(':', 1)[0] if sep else urn


def today():
    return datetime.datetime.now(TZ).date().isoformat()


def export_body(atto, date, today_iso):
    """Corpo di `nuova-ricerca`: l'atto per tipo, data e numero; vigente oggi (V) o multivigente (M)."""
    past = bool(date) and date < today_iso
    body = {
        'formato': 'AKN',
        'tipoRicerca': 'A',
        'modalita': 'C',
        'richiestaExport': 'M' if past else 'V',
        'parametriRicerca': {
            'filtriMap': {'codice_tipo_provvedimento': str(atto['tipoProvvedimentoCodice'])},
            'numeroProvvedimento': int(atto['numeroProvvedimento']),
            'annoProvvedimento': int(atto['annoProvvedimento']),
            'meseProvvedimento': int(atto['meseProvvedimento']),
            'giornoProvvedimento': int(atto['giornoProvvedimento']),
            'titoloContainsType': 'ALL_WORDS',
            'testoContainsType': 'ALL_WORDS',
            'limitaAnniVigenza': False,
        },
    }
    if not past:
        body['dataVigenza'] = today_iso
    return body


def _norm(folder):
    return re.sub(r'[^0-9A-Z_]', '', folder.upper())


def folder_id(atto):
    """Cartella dell'atto nello ZIP: `<TIPO>_<AAAAMMGG>_<numero>`."""
    return '%s_%04d%02d%02d_%s' % (atto['tipoProvvedimentoDescrizione'], int(atto['annoProvvedimento']),
                                   int(atto['meseProvvedimento']), int(atto['giornoProvvedimento']),
                                   atto['numeroProvvedimento'])


def pick_version(names, folder, date):
    """File dell'atto (cartella `folder`, spazi e trattini ignorati) vigente alla data: la versione con
    l'inizio più recente <= data (ORIGINALE = la prima); senza data, l'ultima."""
    want = _norm(folder)
    best = None
    for name in names:
        m = FILE_RE.match(name)
        if not m or _norm(name.split('/', 1)[0]) != want:
            continue
        start = m.group(5) or ''
        if date and start > date:
            continue
        key = (start, int(m.group(6)))
        if best is None or key > best[0]:
            best = (key, name)
    return best[1] if best else None


def name_meta(name):
    """dataGU, codice redazionale e inizio della versione dal nome del file dell'export."""
    m = FILE_RE.match(name)
    if not m:
        return {'dataGU': None, 'codiceRedaz': None, 'dataVigenza': None}
    vig = m.group(5)
    return {'dataGU': m.group(1) + m.group(2) + m.group(3), 'codiceRedaz': m.group(4),
            'dataVigenza': vig.replace('-', '') if vig else None}


def _session():
    s = requests.Session()
    s.headers['Accept'] = 'application/json'
    return s


def _json(r):
    try:
        body = r.json()
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}


def _remaining(deadline, cap):
    """Timeout di una chiamata: il minimo tra cap e il tempo rimasto; FetchError se è finito."""
    left = deadline - time.monotonic()
    if left <= 0:
        raise FetchError('tempo scaduto in attesa di Normattiva')
    return min(cap, left)


def _read_zip(s, url, deadline):
    """ZIP in un solo buffer (letto dall'inizio), entro MAX_ZIP e il tempo rimasto."""
    r = s.get(url, timeout=_remaining(deadline, DOWNLOAD_TIMEOUT), stream=True, allow_redirects=False)
    try:
        if r.status_code != 200:
            raise FetchError(f'download ZIP: HTTP {r.status_code}')
        buf = io.BytesIO()
        for chunk in r.iter_content(1024 * 1024):
            buf.write(chunk)
            if buf.tell() > MAX_ZIP:
                raise FetchError('ZIP troppo grande')
            _remaining(deadline, DOWNLOAD_TIMEOUT)
        buf.seek(0)
        return buf
    finally:
        r.close()


def _export(urn, date, deadline=None):
    """XML Akoma Ntoso dell'atto vigente alla data (None = oggi) e nome del file nello ZIP."""
    deadline = time.monotonic() + TOTAL_DEADLINE if deadline is None else deadline
    s = _session()
    r = s.post(API_BASE + '/atto/dettaglio-atto-urn', json={'urn': api_urn(urn)},
               timeout=_remaining(deadline, HTTP_TIMEOUT))
    if r.status_code in (400, 404):
        raise NotFound(_json(r).get('message') or f'HTTP {r.status_code}')
    if r.status_code != 200:
        raise FetchError(f'dettaglio atto: HTTP {r.status_code}')
    data = _json(r).get('data') or {}
    atto = data.get('atto') or next(iter(data.get('lista') or []), None)
    if not atto:
        raise NotFound('atto non trovato')

    r = s.post(API_BASE + '/ricerca-asincrona/nuova-ricerca', json=export_body(atto, date, today()),
               timeout=_remaining(deadline, HTTP_TIMEOUT))
    token = r.text.strip() if r.status_code in (200, 202) else ''
    if not TOKEN_RE.match(token):
        raise FetchError(f'richiesta export: HTTP {r.status_code}')
    r = s.put(API_BASE + '/ricerca-asincrona/conferma-ricerca', json={'token': token},
              timeout=_remaining(deadline, HTTP_TIMEOUT))
    if r.status_code != 200:
        raise FetchError(f'conferma export: HTTP {r.status_code}')

    while True:
        r = s.get(API_BASE + '/ricerca-asincrona/check-status/' + token,
                  timeout=_remaining(deadline, HTTP_TIMEOUT), allow_redirects=False)
        location = r.headers.get('x-ipzs-location') or ''
        if r.status_code == 303 and location:
            break
        stato = _json(r).get('stato')
        if stato in (4, 5) or r.status_code >= 400:
            raise FetchError(f'export non riuscito (stato {stato}, HTTP {r.status_code})')
        time.sleep(min(POLL_INTERVAL, _remaining(deadline, POLL_INTERVAL)))
    if not location.startswith(DOWNLOAD_PREFIX):
        raise FetchError('link di download inatteso')

    try:
        z = zipfile.ZipFile(_read_zip(s, location, deadline))
        name = pick_version(z.namelist(), folder_id(atto), date)
        if not name:
            raise FetchError('atto assente nello ZIP')
        if z.getinfo(name).file_size > MAX_XML:
            raise FetchError('XML troppo grande')
        return z.read(name), name
    except zipfile.BadZipFile as e:
        raise FetchError('ZIP non valido') from e


def _throttled(urn, date):
    deadline = time.monotonic() + TOTAL_DEADLINE
    if not _lock.acquire(timeout=max(0.0, min(LOCK_TIMEOUT, deadline - time.monotonic()))):
        raise Busy()
    try:
        wait = _last[0] + MIN_INTERVAL - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        return _export(urn, date, deadline)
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
            xml, name = _throttled(urn, date)
            with open(path, 'wb') as f:
                f.write(strip_attachments(xml))
            result = convert_xml(path, quiet=True, no_notes=True)
        except (Busy, NotFound, FetchError):
            raise
        except Exception as e:  # noqa: BLE001 - rete, XML non convertibile
            raise FetchError(type(e).__name__) from e
    if result is None or not result.markdown.strip():
        raise FetchError('conversione non riuscita')
    # Dal nome del file dataGU e codice redazionale; l'inizio della versione dall'XML se c'è
    # (nell'export vigente il nome porta la data della richiesta, non quella della versione).
    xml_meta = result.metadata or {}
    meta = name_meta(name)
    meta['dataVigenza'] = xml_meta.get('dataVigenza') or meta['dataVigenza']
    meta['urn_nir'] = xml_meta.get('urn_nir')
    real = (meta.get('urn_nir') or '').strip().lower()
    # Un allegato (`;262:2`, codice civile) arriva dentro l'XML dell'atto che lo approva: si restituisce
    # l'URN di quell'atto, così lo stesso testo non si importa due volte.
    if not real or (real != urn and not urn.startswith(real + ':')):
        raise NotFound(real or 'URN assente')
    urn = real
    try:
        annexes = render_attachments(xml)
    except ET.ParseError as e:
        raise FetchError('XML degli allegati non valido') from e
    md = relevel(result.markdown) + ('\n' + annexes if annexes else '')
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
