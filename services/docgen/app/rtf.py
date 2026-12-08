"""Lettura e modifica di file RTF a paragrafi, senza toccare i byte fuori dai paragrafi modificati.

Il modello di IA vede il corpo del documento come paragrafi numerati di solo testo; campi, immagini e
oggetti compaiono come segnaposto protetti `⟦k: …⟧`; anche le note a piè di pagina (richiamo e testo), così
restano dove il testo le mette. Intestazioni, piè di pagina e tabelle di servizio (font, colori, stili) non
sono paragrafi: restano come sono. Solo libreria standard.
"""
import re
from dataclasses import dataclass, field

OPEN, CLOSE = '⟦', '⟧'

# Gruppi che non sono testo del corpo: saltati (restano nel file così come sono).
SKIP = {
    'fonttbl', 'colortbl', 'stylesheet', 'info', 'listtable', 'listoverridetable', 'revtbl', 'rsidtbl',
    'filetbl', 'pgdsctbl', 'generator', 'xmlnstbl', 'themedata', 'colorschememapping', 'latentstyles',
    'datastore', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf',
    'nonshppict', 'nonesttables', 'fldinst', 'listtext', 'pntext', 'annotation', 'atnid', 'atnauthor',
}
# Gruppi protetti: un segnaposto nel testo, byte intoccabili.
PROTECTED = {'field': None, 'pict': 'immagine', 'shppict': 'immagine', 'object': 'oggetto', 'shp': 'oggetto',
             'footnote': None, 'chftn': None}
CHARS = {
    'tab': '\t', 'line': '\n', 'emdash': '—', 'endash': '–', 'lquote': '‘', 'rquote': '’',
    'ldblquote': '“', 'rdblquote': '”', 'bullet': '•', 'emspace': ' ', 'enspace': ' ',
}
SYMBOLS = {'~': ' ', '-': '', '_': '-', '\\': '\\', '{': '{', '}': '}'}
TERMINATORS = {'par', 'cell', 'nestcell'}


class RtfError(ValueError):
    """File non RTF o non leggibile."""


@dataclass
class Tok:
    kind: str          # '{', '}', 'cw', 'sym', 'hex', 'text', 'bin'
    start: int
    end: int           # escluso lo spazio che delimita una control word
    name: str = ''
    param: int | None = None
    raw: bytes = b''


@dataclass
class Paragraph:
    n: int
    text: str
    start: int
    end: int
    editable: bool
    cell: bool
    protected: dict[int, tuple[int, int]] = field(default_factory=dict)
    # Indici dei token del paragrafo (per la modifica).
    tok_start: int = field(default=0, repr=False, compare=False)
    tok_end: int = field(default=0, repr=False, compare=False)
    # Primo token del terminatore (\par, \cell o il gruppo che lo racchiude); -1 se il paragrafo non ne ha.
    term_tok: int = field(default=-1, repr=False, compare=False)


def tokenize(data: bytes) -> list[Tok]:
    toks: list[Tok] = []
    i, n = 0, len(data)
    while i < n:
        c = data[i]
        if c == 0x7B:
            toks.append(Tok('{', i, i + 1))
            i += 1
        elif c == 0x7D:
            toks.append(Tok('}', i, i + 1))
            i += 1
        elif c == 0x5C:
            if i + 1 >= n:
                raise RtfError('RTF troncato')
            d = data[i + 1]
            if 0x61 <= d <= 0x7A or 0x41 <= d <= 0x5A:
                j = i + 1
                while j < n and (0x61 <= data[j] <= 0x7A or 0x41 <= data[j] <= 0x5A):
                    j += 1
                name = data[i + 1:j].decode('ascii')
                k = j
                if k < n and data[k] == 0x2D:
                    k += 1
                m = k
                while m < n and 0x30 <= data[m] <= 0x39:
                    m += 1
                param = int(data[j:m]) if m > k else None
                if m == k:
                    m = j
                end = m
                after = m + 1 if m < n and data[m] == 0x20 else m
                if name == 'bin' and param:
                    toks.append(Tok('bin', i, after + param, name, param))
                    i = after + param
                    continue
                toks.append(Tok('cw', i, end, name, param))
                i = after
            elif d == 0x27:
                h = data[i + 2:i + 4]
                try:
                    v = int(h, 16)
                except ValueError as e:
                    raise RtfError('escape esadecimale non valido') from e
                toks.append(Tok('hex', i, i + 4, param=v))
                i += 4
            elif d in (0x0A, 0x0D):
                toks.append(Tok('cw', i, i + 2, 'par'))
                i += 2
            else:
                toks.append(Tok('sym', i, i + 2, chr(d)))
                i += 2
        elif c in (0x0A, 0x0D):
            i += 1
        else:
            j = i
            while j < n and data[j] not in (0x5C, 0x7B, 0x7D, 0x0A, 0x0D):
                j += 1
            toks.append(Tok('text', i, j, raw=data[i:j]))
            i = j
    return toks


def matching(toks: list[Tok], i: int) -> int:
    """Indice della `}` che chiude il gruppo aperto in `i`."""
    depth = 0
    for j in range(i, len(toks)):
        if toks[j].kind == '{':
            depth += 1
        elif toks[j].kind == '}':
            depth -= 1
            if depth == 0:
                return j
    raise RtfError('gruppi RTF non bilanciati')


def group_kind(toks: list[Tok], i: int) -> tuple[str, str]:
    """('skip' | 'protected' | 'normal', etichetta) del gruppo aperto in `i`."""
    j = i + 1
    starred = j < len(toks) and toks[j].kind == 'sym' and toks[j].name == '*'
    if starred:
        j += 1
    name = toks[j].name if j < len(toks) and toks[j].kind == 'cw' else ''
    if name in PROTECTED:
        return 'protected', name
    if starred or name in SKIP:
        return 'skip', name
    # Richiamo di nota ({\super\chftn}, anche con la nota dentro): solo control word prima di un eventuale gruppo.
    for k in range(j, min(len(toks), j + 16)):
        t = toks[k]
        if t.kind == 'cw' and t.name == 'chftn':
            return 'protected', 'chftn'
        if t.kind != 'cw':
            break
    return 'normal', name


class Decoder:
    """Testo dei token, con codepage e `\\ucN`."""

    def __init__(self, codepage: str):
        self.codepage = codepage

    def text(self, toks: list[Tok], i: int, j: int, uc: int = 1) -> str:
        out: list[str] = []
        skip = 0
        ucs = [uc]
        k = i
        while k < j:
            t = toks[k]
            if t.kind == '{':
                kind, _ = group_kind(toks, k)
                if kind != 'normal':
                    k = matching(toks, k) + 1
                    continue
                ucs.append(ucs[-1])
                skip = 0
            elif t.kind == '}':
                if len(ucs) > 1:
                    ucs.pop()
                skip = 0
            elif t.kind == 'cw':
                if t.name == 'uc' and t.param is not None:
                    ucs[-1] = t.param
                elif t.name == 'u' and t.param is not None:
                    out.append(chr(t.param + 65536 if t.param < 0 else t.param))
                    skip = ucs[-1]
                elif t.name in CHARS:
                    # Anche una control word conta come carattere di riserva dopo \u (舠\ldblquote).
                    if skip:
                        skip -= 1
                    else:
                        out.append(CHARS[t.name])
            elif t.kind == 'sym':
                if skip and t.name in SYMBOLS:
                    skip -= 1
                elif t.name in SYMBOLS:
                    out.append(SYMBOLS[t.name])
            elif t.kind == 'hex':
                if skip:
                    skip -= 1
                else:
                    out.append(bytes([t.param]).decode(self.codepage, errors='replace'))
            elif t.kind == 'text':
                raw = t.raw
                if skip:
                    cut = min(skip, len(raw))
                    raw, skip = raw[cut:], skip - cut
                out.append(raw.decode(self.codepage, errors='replace'))
            k += 1
        # Caratteri fuori dal piano base arrivano come coppia surrogata (due control word u): ricomposti.
        return ''.join(out).encode('utf-16-le', 'surrogatepass').decode('utf-16-le', errors='replace')


def codepage_of(toks: list[Tok]) -> str:
    for t in toks[:200]:
        if t.kind == 'cw' and t.name == 'ansicpg' and t.param:
            cp = 'cp%d' % t.param
            try:
                ''.encode(cp)
                return cp
            except LookupError:
                break
    return 'cp1252'


def field_result(toks: list[Tok], i: int, j: int, dec: Decoder) -> str:
    """Testo del risultato di un campo (`\\fldrslt`) nel gruppo i..j."""
    for k in range(i, j):
        if toks[k].kind == 'cw' and toks[k].name == 'fldrslt':
            g = k - 1
            while g > i and toks[g].kind != '{':
                g -= 1
            return ' '.join(dec.text(toks, k + 1, matching(toks, g)).split())
    return ''


def note_label(toks: list[Tok], i: int, j: int, dec: Decoder) -> str:
    """«nota: inizio del testo» della nota a piè di pagina nel gruppo i..j."""
    for k in range(i, j):
        if toks[k].kind == '{' and group_kind(toks, k)[1] == 'footnote':
            text = ' '.join(dec.text(toks, k + 1, matching(toks, k)).split())
            text = text.replace(OPEN, '').replace(CLOSE, '')
            return 'nota' + (': ' + (text[:60] + '…' if len(text) > 60 else text) if text else '')
    return 'nota'


def parse(data: bytes) -> list[Paragraph]:
    if not data.startswith(b'{\\rtf'):
        raise RtfError('il file non è un RTF')
    toks = tokenize(data)
    if not toks or toks[0].kind != '{':
        raise RtfError('il file non è un RTF')
    last = matching(toks, 0)
    dec = Decoder(codepage_of(toks))
    paras: list[Paragraph] = []
    counter = [0]

    depth = 1
    start_tok, start_byte, start_depth, min_depth = 1, toks[0].end, 1, 1
    opens: list[int] = []   # token `{` dei gruppi normali aperti
    texts: list[str] = []
    protected: dict[int, tuple[int, int]] = {}
    uc_stack = [1]
    run_from: int | None = None

    def flush_run(upto: int):
        nonlocal run_from
        if run_from is not None and upto > run_from:
            texts.append(dec.text(toks, run_from, upto, uc_stack[-1]))
        run_from = None

    def close(end_tok: int, end_byte: int, cell: bool, term_tok: int, editable: bool | None = None):
        nonlocal start_tok, start_byte, start_depth, min_depth, texts, protected
        flush_run(term_tok)
        if editable is None:
            editable = depth == start_depth and min_depth >= start_depth
        paras.append(Paragraph(
            n=len(paras) + 1, text=''.join(texts).strip(' '), start=start_byte, end=end_byte,
            editable=editable, cell=cell,
            protected=protected, tok_start=start_tok, tok_end=end_tok + 1, term_tok=term_tok,
        ))
        start_tok, start_byte, start_depth, min_depth = end_tok + 1, end_byte, depth, depth
        texts, protected = [], {}

    k = 1
    while k < last:
        t = toks[k]
        if t.kind == '{':
            kind, name = group_kind(toks, k)
            if kind == 'skip':
                flush_run(k)
                k = matching(toks, k) + 1
                continue
            if kind == 'protected':
                flush_run(k)
                end = matching(toks, k)
                # Richiamo seguito dal gruppo della nota: un solo oggetto.
                if name == 'chftn' and end + 1 < last and toks[end + 1].kind == '{' and group_kind(toks, end + 1)[1] == 'footnote':
                    end = matching(toks, end + 1)
                counter[0] += 1
                if name == 'field':
                    label = field_result(toks, k, end, dec)
                elif name in ('footnote', 'chftn'):
                    label = note_label(toks, k, end, dec)
                else:
                    label = PROTECTED[name]
                texts.append(f'{OPEN}{counter[0]}: {label}{CLOSE}')
                protected[counter[0]] = (t.start, toks[end].end)
                k = end + 1
                continue
            flush_run(k)
            depth += 1
            opens.append(k)
            uc_stack.append(uc_stack[-1])
        elif t.kind == '}':
            flush_run(k)
            if opens:
                opens.pop()
            depth -= 1
            min_depth = min(min_depth, depth)
            if len(uc_stack) > 1:
                uc_stack.pop()
        elif t.kind == 'cw' and t.name in TERMINATORS:
            # LibreOffice chiude il paragrafo in un gruppo di sola formattazione (es. hich, loch, f5, b0 e poi par),
            # chiuso subito dopo. Il gruppo intero fa da terminatore.
            g = opens[-1] if opens else -1
            cell = t.name in ('cell', 'nestcell')
            if (g >= start_tok and k + 1 < last and toks[k + 1].kind == '}'
                    and all(toks[j].kind == 'cw' and toks[j].name not in CHARS and toks[j].name != 'u' for j in range(g + 1, k))):
                opens.pop()
                depth -= 1
                if len(uc_stack) > 1:
                    uc_stack.pop()
                close(k + 1, toks[k + 1].end, cell, g)
                k += 2
                continue
            # Word: testo e terminatore nello stesso gruppo ({\insrsid1 Testo\par }). Le graffe subito dopo il
            # terminatore chiudono il paragrafo: prima quelle dei gruppi aperti nel paragrafo (decidono se è
            # modificabile), poi quelle dei gruppi esterni (restano nel terminatore, non lo rendono di sola lettura).
            j = k + 1
            editable = None
            while j < last and toks[j].kind == '}' and opens:
                if opens[-1] < start_tok and editable is None:
                    editable = depth == start_depth and min_depth >= start_depth
                opens.pop()
                depth -= 1
                if editable is None:
                    min_depth = min(min_depth, depth)
                if len(uc_stack) > 1:
                    uc_stack.pop()
                j += 1
            close(j - 1, toks[j - 1].end, cell, k, editable)
            k = j
            continue
        elif t.kind == 'cw' and t.name == 'uc' and t.param is not None:
            flush_run(k)
            uc_stack[-1] = t.param
        elif run_from is None and t.kind in ('text', 'hex', 'sym', 'cw'):
            run_from = k
        k += 1
    flush_run(last)
    if ''.join(texts).strip():
        paras.append(Paragraph(
            n=len(paras) + 1, text=''.join(texts).strip(' '), start=start_byte, end=toks[last].start,
            editable=depth == start_depth and min_depth >= start_depth, cell=False,
            protected=protected, tok_start=start_tok, tok_end=last,
        ))
    return paras


# ── Modifica ──────────────────────────────────────────────────────────────────


TOKEN_RE = re.compile('⟦(\\d+)(?::[^⟦⟧]*)?⟧')
# Come in CommonMark: il segno apre se seguito da un carattere non spazio e chiude se preceduto da uno; `__` non
# dentro una parola. «5 * 3 * 2» e «nome__file» restano testo.
MARK_RE = re.compile(r'\*\*(?=\S)(.+?)(?<=\S)\*\*|(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)|\*(?=\S)(.+?)(?<=\S)\*')
MARKS = ((1, b'\\b '), (2, b'\\ul '), (3, b'\\i '))


@dataclass
class Edit:
    op: str        # 'sostituisci' | 'inserisci_dopo' | 'elimina'
    n: int         # paragrafo nello stato corrente; inserisci_dopo 0 = in testa
    text: str = ''


class EditError(ValueError):
    """Modifica rifiutata: il messaggio va al modello così com'è."""


@dataclass
class _Shape:
    pos: int            # byte dove comincia il contenuto (o il gruppo che lo racchiude)
    chars: bytes        # control word di carattere dei gruppi aperti al primo contenuto
    tail: bytes         # control word allo stesso livello dopo il contenuto (es. \b0)
    term: bytes         # \par / \cell originale, b'' se il paragrafo non ha terminatore
    term_start: int
    closers: bytes = b''  # graffe di gruppi esterni dopo il terminatore (da conservare anche eliminando)
    pre: bytes = b''    # gruppi saltati (note, segnalibri) dentro il tratto sostituito, prima del testo
    post: bytes = b''   # e dopo il testo: rimessi tali e quali


def _shape(data: bytes, toks: list[Tok], p: Paragraph) -> _Shape:
    has_term = p.term_tok >= 0
    stop = p.term_tok if has_term else p.tok_end
    term_start = toks[p.term_tok].start if has_term else p.end
    stack: list[int] = []
    levels: list[list[bytes]] = []
    pos, chars, tail = None, b'', []
    skips: list[tuple[int, int, bool]] = []
    k = p.tok_start
    while k < stop:
        t = toks[k]
        content = False
        if t.kind == '{':
            kind, _ = group_kind(toks, k)
            if kind == 'skip':
                end = matching(toks, k)
                skips.append((t.start, toks[end].end, pos is None))
                k = end + 1
                continue
            if kind == 'protected':
                content = True
                nxt = matching(toks, k) + 1
            else:
                stack.append(k)
                levels.append([])
        elif t.kind == '}':
            if stack:
                stack.pop()
                levels.pop()
        elif t.kind == 'cw':
            if t.name in CHARS or t.name == 'u':
                content = True
            elif pos is None and levels:
                levels[-1].append(data[t.start:t.end])
            elif pos is not None and not stack:
                tail.append(data[t.start:t.end])
        elif t.kind == 'sym':
            content = t.name in SYMBOLS
        elif t.kind in ('text', 'hex', 'bin'):
            content = True
        if content and pos is None:
            pos = toks[stack[0]].start if stack else t.start
            chars = b''.join(b for lv in levels for b in lv)
        k = nxt if content and t.kind == '{' else k + 1
    if pos is None:
        pos = term_start
    term = data[term_start:p.end] if has_term else b''
    closers = b''
    tt = toks[p.term_tok] if has_term else None
    if tt is not None and tt.kind == 'cw' and p.tok_end - 1 > p.term_tok:
        # Graffe dopo il terminatore: quelle dei gruppi aperti nel paragrafo (ancora in `stack`) spariscono col
        # tratto sostituito; quelle dei gruppi esterni restano.
        closers = b'}' * (p.tok_end - 1 - p.term_tok - len(stack))
        term = data[tt.start:tt.end] + b' ' + closers
    pre = b''.join(data[a:b] for a, b, before in skips if before and a >= pos)
    post = b''.join(data[a:b] for a, b, before in skips if not before)
    return _Shape(pos, chars, b''.join(tail), term, term_start, closers, pre, post)


def _escape(s: str, codepage: str) -> bytes:
    out = bytearray()
    for c in s:
        if c == '\n':
            out += b'\\line '
        elif c == '\t':
            out += b'\\tab '
        elif c == '\r':
            continue
        elif c in '\\{}':
            out += b'\\' + c.encode()
        elif 0x20 <= ord(c) < 0x7F:
            out += c.encode()
        else:
            try:
                b = c.encode(codepage)
            except UnicodeEncodeError:
                b = b''
            if len(b) == 1:
                out += b"\\'%02x" % b[0]
            else:
                units = c.encode('utf-16-le')
                for i in range(0, len(units), 2):
                    u = int.from_bytes(units[i:i + 2], 'little')
                    out += b'\\u%d?' % (u - 65536 if u > 32767 else u)
    return bytes(out)


def _body(text: str, codepage: str, objects: dict[int, bytes]) -> bytes:
    """Testo con escape, markup **/*/__ e segnaposto sostituiti dai byte degli oggetti protetti."""
    out = bytearray()
    at = 0
    for m in TOKEN_RE.finditer(text):
        out += _marked(text[at:m.start()], codepage)
        out += objects[int(m.group(1))]
        at = m.end()
    out += _marked(text[at:], codepage)
    return bytes(out)


def _marked(s: str, codepage: str) -> bytes:
    out = bytearray()
    at = 0
    for m in MARK_RE.finditer(s):
        out += _escape(s[at:m.start()], codepage)
        for g, cw in MARKS:
            if m.group(g) is not None:
                out += b'{' + cw + _escape(m.group(g), codepage) + b'}'
        at = m.end()
    out += _escape(s[at:], codepage)
    return bytes(out)


def _check_objects(text: str, p: Paragraph) -> None:
    seen: list[int] = [int(m.group(1)) for m in TOKEN_RE.finditer(text)]
    for k in seen:
        if k not in p.protected:
            raise EditError(f'{OPEN}{k}{CLOSE} non esiste nel paragrafo {p.n}: usa solo i segnaposto del paragrafo')
    for k in set(seen):
        if seen.count(k) > 1:
            raise EditError(f'{OPEN}{k}{CLOSE} ripetuto: ogni segnaposto va scritto una sola volta')
    for k in p.protected:
        if k not in seen:
            raise EditError(f'il paragrafo {p.n} contiene il campo {OPEN}{k}{CLOSE}: va mantenuto nel testo')


def _apply_one(data: bytes, e: Edit) -> bytes:
    toks = tokenize(data)
    ps = parse(data)
    cp = codepage_of(toks)
    low = 0 if e.op == 'inserisci_dopo' else 1
    if not low <= e.n <= len(ps):
        raise EditError(f'paragrafo {e.n} inesistente: il documento ne ha {len(ps)}')
    if e.op == 'inserisci_dopo':
        if OPEN in e.text or CLOSE in e.text:
            raise EditError(f'un paragrafo nuovo non può contenere segnaposto {OPEN}…{CLOSE}')
        body = _body(e.text, cp, {})
        if not ps:
            end = matching(toks, 0)
            at = toks[end].start
            return data[:at] + b'{\\uc1 ' + body + b'}\\par ' + data[at:]
        if e.n == 0:
            first = ps[0]
            sh = _shape(data, toks, first)
            group = b'{' + sh.chars + b'\\uc1 ' + body + b'}'
            return data[:sh.pos] + group + b'\\par ' + data[sh.pos:]
        p = ps[e.n - 1]
        sh = _shape(data, toks, p)
        group = b'{' + sh.chars + b'\\uc1 ' + body + b'}'
        if p.cell:
            return data[:sh.term_start] + b'\\par' + group + data[sh.term_start:]
        if not sh.term:
            return data[:p.end] + b'\\par ' + group + data[p.end:]
        return data[:p.end] + group + b'\\par ' + data[p.end:]
    if e.op not in ('sostituisci', 'elimina'):
        raise EditError(f'operazione sconosciuta: {e.op}')
    p = ps[e.n - 1]
    if not p.editable:
        raise EditError(f'il paragrafo {p.n} non si può modificare (formattazione su più paragrafi)')
    sh = _shape(data, toks, p)
    head = data[p.start:sh.pos]
    if e.op == 'elimina':
        new = head + sh.pre + sh.post + sh.tail + (sh.term if p.cell else sh.closers)
    else:
        _check_objects(e.text, p)
        objects = {k: data[s:t] for k, (s, t) in p.protected.items()}
        new = head + sh.pre + b'{' + sh.chars + b'\\uc1 ' + _body(e.text, cp, objects) + b'}' + sh.post + sh.tail + sh.term
    return data[:p.start] + new + data[p.end:]


def apply(data: bytes, edits: list[Edit]) -> bytes:
    """Modifiche in sequenza: ogni numero di paragrafo si riferisce allo stato dopo le precedenti."""
    for e in edits:
        data = _apply_one(data, e)
    return data
