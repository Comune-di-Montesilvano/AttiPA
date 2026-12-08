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
import logging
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
log = logging.getLogger('normattiva-gateway')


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


def _cell(e):
    """Testo di una cella di tabella su una riga, `|` protetto."""
    return ' '.join(''.join(e.itertext()).split()).replace('|', '\\|')


def _table(table):
    """Tabella AKN in Markdown: righe e colonne conservate, righe corte completate con celle vuote."""
    rows = [[_cell(c) for c in tr if _local(c.tag) in ('th', 'td')] for tr in table.iter() if _local(tr.tag) == 'tr']
    rows = [r for r in rows if r]
    if not rows:
        return []
    width = max(len(r) for r in rows)
    rows = [r + [''] * (width - len(r)) for r in rows]

    def line(r):
        return '| ' + ' | '.join(r) + ' |'
    return [line(rows[0]), line(['---'] * width)] + [line(r) for r in rows[1:]] + ['']


def _blocks(e):
    """`<p>` e `<table>` del corpo in ordine; il contenuto di una tabella non esce anche come paragrafi."""
    for child in e:
        if _local(child.tag) in ('p', 'table'):
            yield child
        else:
            yield from _blocks(child)


def _text_title(label, text):
    """Titolo scritto in testa al primo testo dell'allegato («((Allegato I.01» e, sotto, «Contratti collettivi»)."""
    lines = [l.strip(' ()') for l in text.split('\n') if l.strip(' ()')][:2]
    if len(lines) == 2 and attachment_label(lines[0])[0] == label and not attachment_label(lines[1])[0]:
        return lines[1].rstrip('.')
    return None


def _doc_text(doc):
    """Testo del corpo di un allegato: righe dei `<p>` conservate, paragrafi separati da una riga vuota, tabelle in Markdown."""
    body = next((e for e in doc.iter() if _local(e.tag) == 'mainBody'), None)
    if body is None:
        return ''
    out = []
    for p in _blocks(body):
        if _local(p.tag) == 'table':
            if out and out[-1] != '':
                out.append('')
            out.extend(_table(p))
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
    # Parti dello stesso allegato non consecutive nell'XML: raccolte sotto un solo titolo, nell'ordine di comparsa.
    order = list(dict.fromkeys(it[0] for it in items))
    items = [it for label in order for it in items if it[0] == label]
    out = []
    current = None
    for label, art, other, text in items:
        if label != current:
            title = titles.get(label) or _text_title(label, text)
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


def _first_start(names, folder):
    """Inizio della prima versione dell'atto nello ZIP (AAAA-MM-GG); None se c'è l'ORIGINALE o nessun file."""
    want = _norm(folder)
    starts = []
    for name in names:
        m = FILE_RE.match(name)
        if m and _norm(name.split('/', 1)[0]) == want:
            if not m.group(5):
                return None
            starts.append(m.group(5))
    return min(starts) if starts else None


def _same_act(lista, urn):
    """Tra gli atti del dettaglio, quello con data e numero dell'URN; più atti → avviso nel log."""
    atti = [a for a in lista if isinstance(a, dict)]
    if len(atti) > 1:
        log.warning('dettaglio atto %s: %d atti per lo stesso URN', api_urn(urn), len(atti))
    m = URN_RE.match(api_urn(urn))
    if m:
        day = m.group('date')
        numero = api_urn(urn).partition(';')[2]
        for a in atti:
            try:
                same = ('%04d-%02d-%02d' % (int(a['annoProvvedimento']), int(a['meseProvvedimento']), int(a['giornoProvvedimento'])) == day
                        and str(a.get('numeroProvvedimento')).strip().lower() == numero)
            except (KeyError, TypeError, ValueError):
                same = False
            if same:
                return a
    return atti[0] if atti else None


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
    if r.status_code == 200:
        data = _json(r).get('data') or {}
        atto = data.get('atto') or _same_act(data.get('lista') or [], urn)
        if not atto:
            raise NotFound('atto non trovato')
    else:
        # Il dettaglio di alcuni atti risponde sempre 500 (L. 296/2006, 2026-12-01) mentre ricerca ed export
        # funzionano: l'atto si prende dalla ricerca per anno e numero.
        atto = _atto_by_search(urn, deadline)
        if not atto:
            raise FetchError(f'dettaglio atto: HTTP {r.status_code}')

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
        if r.status_code == 303:
            if not location:
                raise FetchError('export pronto senza link di download')
            break
        stato = _json(r).get('stato')
        try:
            stato = int(stato)
        except (TypeError, ValueError):
            pass
        if stato in (4, 5) or r.status_code >= 400:
            raise FetchError(f'export non riuscito (stato {stato}, HTTP {r.status_code})')
        time.sleep(min(POLL_INTERVAL, _remaining(deadline, POLL_INTERVAL)))
    if not location.startswith(DOWNLOAD_PREFIX):
        raise FetchError('link di download inatteso')

    try:
        z = zipfile.ZipFile(_read_zip(s, location, deadline))
        name = pick_version(z.namelist(), folder_id(atto), date)
        if not name:
            first = _first_start(z.namelist(), folder_id(atto))
            if date and first and first > date:
                raise DateError(f'nessuna versione vigente al {date}: la prima disponibile è in vigore dal {first}')
            raise FetchError('atto assente nello ZIP')
        if z.getinfo(name).file_size > MAX_XML:
            raise FetchError('XML troppo grande')
        return z.read(name), name
    except zipfile.BadZipFile as e:
        raise FetchError('ZIP non valido') from e


def _atto_by_search(urn, deadline):
    """Atto di `ricerca/avanzata` con lo stesso URN, con i campi del dettaglio che servono all'export; None se assente."""
    target = api_urn(urn)
    m = RESOLVE_URN_RE.match(target)
    if not m:
        return None
    try:
        atti = _post_search('/ricerca/avanzata', _search_body(annoProvvedimento=int(m.group(2)), numeroProvvedimento=m.group(5)),
                            deadline)
    except FetchError:
        return None
    for atto in atti:
        denominazione = (atto.get('denominazioneAtto') or '').strip().upper()
        if denominazione in CODE_BY_DENOMINAZIONE and urn_of(atto) == target:
            return dict(atto, tipoProvvedimentoCodice=CODE_BY_DENOMINAZIONE[denominazione],
                        tipoProvvedimentoDescrizione=denominazione)
    return None


def _throttled_call(fn):
    """`fn(deadline)` con il lock di tutte le chiamate a Normattiva e la pausa tra due richieste."""
    deadline = time.monotonic() + TOTAL_DEADLINE
    if not _lock.acquire(timeout=max(0.0, min(LOCK_TIMEOUT, deadline - time.monotonic()))):
        raise Busy()
    try:
        wait = _last[0] + MIN_INTERVAL - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        return fn(deadline)
    finally:
        _last[0] = time.monotonic()
        _lock.release()


def _throttled(urn, date):
    return _throttled_call(lambda deadline: _export(urn, date, deadline))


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
        except (Busy, NotFound, FetchError, DateError):
            raise
        except Exception as e:  # noqa: BLE001 - rete, XML non convertibile
            raise FetchError(type(e).__name__) from e
    if result is None or not result.markdown.strip():
        raise FetchError('conversione non riuscita')
    # Dal nome del file dataGU e codice redazionale; l'inizio della versione dall'XML se c'è. Nell'export
    # vigente il nome porta il giorno della richiesta, non l'inizio della versione: senza data nell'XML, None
    # (chi riceve sa che la data non è nota); nel multivigente il nome porta l'inizio vero.
    xml_meta = result.metadata or {}
    meta = name_meta(name)
    multivigente = bool(date) and date < today()
    meta['dataVigenza'] = xml_meta.get('dataVigenza') or (meta['dataVigenza'] if multivigente else None)
    meta['urn_nir'] = xml_meta.get('urn_nir')
    real = (meta.get('urn_nir') or '').strip().lower()
    # Un allegato (`;262:2`, codice civile) arriva dentro l'XML dell'atto che lo approva: si restituisce
    # l'URN di quell'atto, così lo stesso testo non si importa due volte.
    if not real or (real != urn and not urn.startswith(real + ':')):
        raise NotFound(real or 'URN assente')
    urn = real
    avvisi = []
    try:
        annexes = render_attachments(xml)
    except ET.ParseError as e:
        # Il corpo è già convertito: meglio la legge senza allegati che nessun testo.
        log.warning('allegati di %s non leggibili: %s', urn, type(e).__name__)
        annexes = ''
        avvisi.append("allegati non leggibili: scaricato solo il testo dell'atto")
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
        'avvisi': avvisi,
    }


# ------------------------------------------------------------------ ricerca sincrona e atti aggiornati
# `ricerca/avanzata` e `ricerca/aggiornati` (specifica API, par. 1.3.2 e 1.3.10). `classeProvvedimento`:
# 1 senza aggiornamenti, 2 aggiornato, 3 abrogato; senza filtro escono anche gli abrogati. Il dettaglio
# dell'atto non distingue gli abrogati (verificato su D.Lgs. 50/2016, 2026-12-01).

TYPE_BY_DENOMINAZIONE = {
    'LEGGE': 'legge',
    'DECRETO LEGISLATIVO': 'decreto.legislativo',
    'DECRETO-LEGGE': 'decreto.legge',
    'DECRETO DEL PRESIDENTE DELLA REPUBBLICA': 'decreto.del.presidente.della.repubblica',
    'REGIO DECRETO': 'regio.decreto',
    'REGIO DECRETO LEGISLATIVO': 'regio.decreto.legislativo',
    'REGIO DECRETO-LEGGE': 'regio.decreto.legge',
    'COSTITUZIONE': 'costituzione',
    'LEGGE COSTITUZIONALE': 'legge.costituzionale',
    'DECRETO LEGISLATIVO LUOGOTENENZIALE': 'decreto.legislativo.luogotenenziale',
    'DECRETO-LEGGE LUOGOTENENZIALE': 'decreto.legge.luogotenenziale',
    'DECRETO LUOGOTENENZIALE': 'decreto.luogotenenziale',
}
# Codice del tipo per l'export (`tipologiche/denominazione-atto`, letto 2026-12-01): serve quando il dettaglio
# dell'atto non risponde e l'atto arriva dalla ricerca, che riporta solo la denominazione.
CODE_BY_DENOMINAZIONE = {
    'LEGGE': 'PLE',
    'DECRETO LEGISLATIVO': 'PLL',
    'DECRETO-LEGGE': 'PDL',
    'DECRETO DEL PRESIDENTE DELLA REPUBBLICA': 'PPR',
    'REGIO DECRETO': 'PRD',
    'REGIO DECRETO LEGISLATIVO': 'RDL',
    'REGIO DECRETO-LEGGE': 'PRL',
    'COSTITUZIONE': 'COS',
    'LEGGE COSTITUZIONALE': 'PLC',
    'DECRETO LEGISLATIVO LUOGOTENENZIALE': 'PLG',
    'DECRETO-LEGGE LUOGOTENENZIALE': 'DLL',
    'DECRETO LUOGOTENENZIALE': 'PLU',
}
# DECRETO, DECRETO MINISTERIALE e DPCM non hanno un URN `urn:nir:stato:` deducibile dalla denominazione
# (emanante nel prefisso): restano fuori dai candidati.
DENOMINAZIONE_BY_TYPE = {v: k for k, v in TYPE_BY_DENOMINAZIONE.items()}
RESOLVE_URN_RE = re.compile(r'^urn:nir:stato:([a-z]+(?:\.[a-z]+)*):(\d{4})-(\d{2})-(\d{2});(\d{1,5}[a-z]*)$')
NUMBER_RE = re.compile(r'^\d{1,5}(-?[a-z]+)?$')
MAX_TITLE_WORDS = 6
MAX_TITLE_CHARS = 80
MAX_TITLE_RESULTS = 5
MAX_UPDATED_DAYS = 366
SEARCH_PAGE = 50


def urn_of(atto):
    """URN dell'atto di un risultato di ricerca; None per le denominazioni senza URN noto."""
    kind = TYPE_BY_DENOMINAZIONE.get((atto.get('denominazioneAtto') or '').strip().upper())
    try:
        y, m, d = int(atto['annoProvvedimento']), int(atto['meseProvvedimento']), int(atto['giornoProvvedimento'])
    except (KeyError, TypeError, ValueError):
        return None
    numero = str(atto.get('numeroProvvedimento') or '').strip().lower()
    if not kind or not NUMBER_RE.match(numero):
        return None
    return 'urn:nir:stato:%s:%04d-%02d-%02d;%s' % (kind, y, m, d, numero)


def _post_search(path, body, deadline):
    r = _session().post(API_BASE + path, json=body, timeout=_remaining(deadline, HTTP_TIMEOUT))
    if r.status_code != 200:
        raise FetchError(f'{path}: HTTP {r.status_code}')
    atti = _json(r).get('listaAtti') or []
    return [a for a in atti if isinstance(a, dict)]


def _search(body):
    return _throttled_call(lambda deadline: _post_search('/ricerca/avanzata', body, deadline))


def _updated_call(body):
    return _throttled_call(lambda deadline: _post_search('/ricerca/aggiornati', body, deadline))


def _candidate(atto, vigente):
    return {
        'urn': urn_of(atto),
        'estremi': (atto.get('descrizioneAtto') or '').strip(),
        'titolo': re.sub(r'\s+', ' ', atto.get('titoloAtto') or '').strip(' []'),
        'codiceRedaz': (atto.get('codiceRedazionale') or '').strip(),
        'dataGU': atto.get('dataGU'),
        'vigente': vigente,
    }


def _search_body(page=SEARCH_PAGE, **fields):
    body = {'orderType': 'recente', 'paginazione': {'paginaCorrente': 1, 'numeroElementiPerPagina': page}}
    body.update({k: v for k, v in fields.items() if v is not None})
    return body


def _same_day(atto, month, day):
    try:
        return (int(atto.get('meseProvvedimento')), int(atto.get('giornoProvvedimento'))) == (month, day)
    except (TypeError, ValueError):
        return False


def resolve(urn=None, tipo=None, anno=None, numero=None, titolo=None):
    """Candidati per URN, per tipo/anno/numero (tutti, con `vigente`) o per parole del titolo
    (solo vigenti, al massimo 5). Nessuna scelta tra più atti: decide chi chiama."""
    if titolo is not None:
        words = titolo.split()
        if not words or len(words) > MAX_TITLE_WORDS or len(titolo) > MAX_TITLE_CHARS:
            raise ValueError('parole del titolo: al massimo %d e %d caratteri' % (MAX_TITLE_WORDS, MAX_TITLE_CHARS))
        out = []
        for classe in ('2', '1'):
            body = _search_body(MAX_TITLE_RESULTS, titoloRicerca=' '.join(words), classeProvvedimento=classe)
            out += [c for c in (_candidate(a, True) for a in _search(body)) if c['urn']]
            if len(out) >= MAX_TITLE_RESULTS:
                break
        return out[:MAX_TITLE_RESULTS]

    day = None
    if urn is not None:
        m = RESOLVE_URN_RE.match(urn.strip().lower())
        if not m:
            raise ValueError(BAD_REF)
        tipo, anno, numero = m.group(1), int(m.group(2)), m.group(5)
        day = (int(m.group(3)), int(m.group(4)))
    if anno is None or numero is None:
        raise ValueError('indicare URN, anno e numero oppure parole del titolo')
    numero = str(numero).strip().lower()
    if not NUMBER_RE.match(numero) or not 1800 <= int(anno) <= datetime.datetime.now(TZ).year:
        raise ValueError('anno o numero non validi')
    if tipo is not None and tipo not in DENOMINAZIONE_BY_TYPE:
        raise ValueError('tipo di atto non riconosciuto')
    fields = {'annoProvvedimento': int(anno), 'numeroProvvedimento': numero,
              'denominazioneAtto': DENOMINAZIONE_BY_TYPE.get(tipo) if tipo else None}
    atti = _search(_search_body(**fields))
    if day:
        atti = [a for a in atti if _same_day(a, *day)]
    if tipo:
        atti = [a for a in atti if TYPE_BY_DENOMINAZIONE.get((a.get('denominazioneAtto') or '').strip().upper()) == tipo]
    if not atti:
        return []
    abrogati = {a.get('codiceRedazionale') for a in _search(_search_body(classeProvvedimento='3', **fields))}
    return [c for c in (_candidate(a, a.get('codiceRedazionale') not in abrogati) for a in atti) if c['urn']]


def updated(dal, al):
    """Atti modificati tra due date (AAAA-MM-GG, comprese): URN se noto, codice redazionale, data."""
    try:
        d0, d1 = datetime.date.fromisoformat(dal), datetime.date.fromisoformat(al)
    except ValueError as e:
        raise DateError('date non valide') from e
    if d1 < d0 or (d1 - d0).days > MAX_UPDATED_DAYS:
        raise DateError('intervallo non valido: al massimo %d giorni' % MAX_UPDATED_DAYS)
    atti = _updated_call({'dataInizioAggiornamento': d0.isoformat() + 'T00:00:00.000Z',
                          'dataFineAggiornamento': d1.isoformat() + 'T23:59:59.999Z'})
    return [{'urn': urn_of(a), 'codiceRedaz': (a.get('codiceRedazionale') or '').strip(),
             'dataUltimaModifica': a.get('dataUltimaModifica')} for a in atti]
