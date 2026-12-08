"""Lettore RTF a paragrafi: RTF fittizi scritti a mano (mai modelli veri dell'ente)."""
import pytest

from app.rtf import RtfError, parse

HEADER_FOOTER = (
    rb'{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0\fswiss Arial;}}{\colortbl;\red0\green0\blue0;}'
    rb'{\stylesheet{\s0 Normal;}}{\info{\title Titolo}{\author X}}{\*\generator Prova;}'
    rb'{\header \pard Intestazione\par}{\footer \pard Pie di pagina\par}{\headerf \pard Prima\par}'
    rb'\pard\plain Corpo{\footnote \pard nota\par}\par}'
)


def test_paragrafi_semplici():
    ps = parse(rb'{\rtf1\ansi\ansicpg1252{\fonttbl{\f0 Arial;}}\pard\f0\fs24 IL DIRIGENTE\par Premesso che\par}')
    assert [p.text for p in ps] == ['IL DIRIGENTE', 'Premesso che']
    assert [p.n for p in ps] == [1, 2]
    assert all(p.editable and not p.cell for p in ps)


def test_codifiche():
    assert parse(rb"{\rtf1\ansi \'e0 \u8220?x\u8221? \uc0\u8805 1\par}")[0].text == '\u00e0 \u201cx\u201d \u22651'
    assert parse(rb"{\rtf1\ansi \uc2\u947 xxy\par}")[0].text == '\u03b3y'
    assert parse(rb"{\rtf1\ansi \u8364\'80 euro\par}")[0].text == '\u20ac euro'
    assert parse(rb"{\rtf1\ansi a\tab b\line c\~d\-e\_f\emdash g\par}")[0].text == 'a\tb\nc\u00a0de-f\u2014g'


def test_codepage():
    assert parse(rb"{\rtf1\ansi\ansicpg1251 \'c0\par}")[0].text == '\u0410'


def test_destinazioni_saltate():
    # Intestazioni e piè di pagina saltati; la nota resta nel testo come segnaposto.
    assert [p.text for p in parse(HEADER_FOOTER)] == ['Corpo⟦1: nota: nota⟧']


def test_campo_protetto():
    p = parse(rb'{\rtf1\ansi Det. n. {\field{\*\fldinst MERGEFIELD NUM}{\fldrslt 123/2026}} del\par}')[0]
    assert p.text == 'Det. n. \u27e61: 123/2026\u27e7 del'
    assert list(p.protected) == [1]
    s, e = p.protected[1]
    assert s >= p.start and e <= p.end


def test_immagine_e_oggetto_protetti():
    data = (rb'{\rtf1\ansi A {\*\shppict{\pict\pngblip 89504e47}}{\nonshppict{\pict\wmetafile8 0100}} B '
            rb'{\object\objemb{\*\objdata 0105}} C\par D {\field{\*\fldinst PAGE}{\fldrslt 1}}\par}')
    ps = parse(data)
    assert ps[0].text == 'A \u27e61: immagine\u27e7 B \u27e62: oggetto\u27e7 C'
    assert ps[1].text == 'D \u27e63: 1\u27e7'


def test_celle():
    ps = parse(rb'{\rtf1\ansi\trowd\cellx1000\cellx2000\pard\intbl A\cell B\cell\row\pard fine\par}')
    assert [p.text for p in ps] == ['A', 'B', 'fine']
    assert [p.cell for p in ps] == [True, True, False]


def test_gruppo_su_piu_paragrafi_sola_lettura():
    ps = parse(rb'{\rtf1\ansi {\b TITOLO\par sotto}\par fine\par}')
    assert [p.text for p in ps] == ['TITOLO', 'sotto', 'fine']
    assert [p.editable for p in ps] == [False, False, True]


def test_gruppo_che_contiene_paragrafi_interi():
    ps = parse(rb'{\rtf1\ansi {\b A\par B\par}\par}')
    assert [p.text for p in ps] == ['A', 'B', '']
    assert [p.editable for p in ps] == [False, True, True]


def test_paragrafi_vuoti_inclusi():
    assert [p.text for p in parse(rb'{\rtf1\ansi A\par\par  \par B\par}')] == ['A', '', '', 'B']


def test_ultimo_paragrafo_senza_par():
    ps = parse(rb'{\rtf1\ansi A\par ultimo}')
    assert [p.text for p in ps] == ['A', 'ultimo']


def test_binario_saltato():
    assert parse(rb'{\rtf1\ansi A{\pict\bin3 }{x}\par}')[0].text == 'A\u27e61: immagine\u27e7'


def test_non_rtf():
    for data in (b'%PDF-1.4', b'', b'{\\rtf1 senza chiusura'):
        with pytest.raises(RtfError):
            parse(data)


def test_intervalli_coprono_il_testo():
    # Solo la chiusura finale del documento (non quella dentro la nota).
    data = HEADER_FOOTER.removesuffix(rb'\par}') + rb'\par Secondo\par\trowd\pard\intbl X\cell\row}'
    ps = parse(data)
    assert [p.text for p in ps] == ['Corpo⟦1: nota: nota⟧', 'Secondo', 'X']
    for p in ps:
        assert data[p.start:p.end].rstrip().endswith((b'\\par', b'\\cell'))
    assert all(a.end <= b.start for a, b in zip(ps, ps[1:]))


def test_segnaposto_stabili():
    data = rb'{\rtf1\ansi {\field{\*\fldinst A}{\fldrslt x}}\par {\field{\*\fldinst B}{\fldrslt y}}\par}'
    assert [p.text for p in parse(data)] == [p.text for p in parse(data)] == ['\u27e61: x\u27e7', '\u27e62: y\u27e7']


def test_carattere_di_riserva_come_control_word():
    u = b'\\' + b'u'
    data = rb"{\rtf1\ansi " + u + rb"8220\ldblquote x" + u + rb"8221\rdblquote\par}"
    assert parse(data)[0].text == '“x”'
    assert parse(rb"{\rtf1\ansi \uc2\u947\'e0\emdash y\par}")[0].text == 'γy'


def test_celle_di_tabelle_annidate_separate():
    doc = (rb'{\rtf1\ansi \trowd\cellx6000\pard\intbl\itap2 Prima\nestcell Seconda\nestcell'
           rb'{\*\nesttableprops\trowd\cellx3000\cellx6000\nestrow}{\nonesttables\par}\cell\row\pard Dopo\par}')
    ps = parse(doc)
    texts = [p.text for p in ps if p.text]
    assert texts == ['Prima', 'Seconda', 'Dopo']
    assert ps[0].cell and ps[1].cell


def test_nota_come_segnaposto_al_suo_posto():
    doc = rb'{\rtf1\ansi \pard Testo{\super\chftn}{\footnote\pard\plain{\super\chftn} Nota di prova.\par} e segue\par}'
    p = parse(doc)[0]
    assert p.text == 'Testo⟦1: nota: Nota di prova.⟧ e segue'
    assert list(p.protected) == [1]
