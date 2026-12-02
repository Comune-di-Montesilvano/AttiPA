"""Lettura e modifica di file RTF a paragrafi, senza toccare i byte fuori dai paragrafi modificati.

Il modello di IA vede il corpo del documento come paragrafi numerati di solo testo; campi, immagini e
oggetti compaiono come segnaposto protetti `⟦k: …⟧`. Intestazioni, piè di pagina, note e tabelle di
servizio (font, colori, stili) non sono paragrafi: restano come sono. Solo libreria standard.
"""
from dataclasses import dataclass, field

OPEN, CLOSE = '⟦', '⟧'

# Gruppi che non sono testo del corpo: saltati (restano nel file così come sono).
SKIP = {
    'fonttbl', 'colortbl', 'stylesheet', 'info', 'listtable', 'listoverridetable', 'revtbl', 'rsidtbl',
    'filetbl', 'pgdsctbl', 'generator', 'xmlnstbl', 'themedata', 'colorschememapping', 'latentstyles',
    'datastore', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf',
    'footnote', 'nonshppict', 'fldinst', 'listtext', 'pntext', 'annotation', 'atnid', 'atnauthor',
}
# Gruppi protetti: un segnaposto nel testo, byte intoccabili.
PROTECTED = {'field': None, 'pict': 'immagine', 'shppict': 'immagine', 'object': 'oggetto', 'shp': 'oggetto'}
CHARS = {
    'tab': '\t', 'line': '\n', 'emdash': '—', 'endash': '–', 'lquote': '‘', 'rquote': '’',
    'ldblquote': '“', 'rdblquote': '”', 'bullet': '•', 'emspace': ' ', 'enspace': ' ',
}
SYMBOLS = {'~': ' ', '-': '', '_': '-', '\\': '\\', '{': '{', '}': '}'}
TERMINATORS = {'par', 'cell'}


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
                    out.append(CHARS[t.name])
            elif t.kind == 'sym':
                if t.name in SYMBOLS:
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
        return ''.join(out)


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
    pieces: list[tuple[int, int]] = []   # intervalli di token di testo del paragrafo
    texts: list[str] = []
    protected: dict[int, tuple[int, int]] = {}
    uc_stack = [1]
    run_from: int | None = None

    def flush_run(upto: int):
        nonlocal run_from
        if run_from is not None and upto > run_from:
            texts.append(dec.text(toks, run_from, upto, uc_stack[-1]))
        run_from = None

    def close(end_tok: int, end_byte: int, cell: bool):
        nonlocal start_tok, start_byte, start_depth, min_depth, texts, protected
        flush_run(end_tok)
        paras.append(Paragraph(
            n=len(paras) + 1, text=''.join(texts).strip(' '), start=start_byte, end=end_byte,
            editable=depth == start_depth and min_depth >= start_depth, cell=cell,
            protected=protected, tok_start=start_tok, tok_end=end_tok + 1,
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
                counter[0] += 1
                label = field_result(toks, k, end, dec) if name == 'field' else PROTECTED[name]
                texts.append(f'{OPEN}{counter[0]}: {label}{CLOSE}')
                protected[counter[0]] = (t.start, toks[end].end)
                k = end + 1
                continue
            flush_run(k)
            depth += 1
            uc_stack.append(uc_stack[-1])
        elif t.kind == '}':
            flush_run(k)
            depth -= 1
            min_depth = min(min_depth, depth)
            if len(uc_stack) > 1:
                uc_stack.pop()
        elif t.kind == 'cw' and t.name in TERMINATORS:
            close(k, t.end, t.name == 'cell')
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
