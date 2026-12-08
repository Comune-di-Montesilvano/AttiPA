from normattiva2md import convert_xml

from app import source
from app.source import attachment_label, render_attachments, strip_attachments

FIXTURE = 'tests/fixtures/allegati.xml'
URN = 'urn:nir:stato:decreto.legislativo:2023-03-31;36'
NAME = 'DECRETO LEGISLATIVO_20230331_36/2023-03-31_23G00044_VIGENZA_2026-12-01_V0.xml'


def _xml():
    with open(FIXTURE, 'rb') as f:
        return f.read()


def test_attachment_label():
    assert attachment_label('Allegato I.1-art. 3') == ('I.1', '3', None)
    assert attachment_label('Allegati - Allegato I.01 art. 1') == ('I.01', '1', None)
    assert attachment_label('Allegato II.14-Allegato II.14 bis art. 2') == ('II.14-bis', '2', None)
    assert attachment_label('Allegato I.11-art. 6 bis') == ('I.11', '6-bis', None)
    assert attachment_label('Allegato I.11 - art. 6') == ('I.11', '6', None)
    assert attachment_label('Allegato I 13') == ('I.13', None, None)
    assert attachment_label('Allegato II.18-Tabella A') == ('II.18', None, 'Tabella A')
    assert attachment_label('Allegato II.14-Allegato II.14 bis Tabella B') == ('II.14-bis', None, 'Tabella B')
    assert attachment_label('Allegati - Indice allegati') == (None, None, None)
    assert attachment_label('Allegato I.1-art 4') == ('I.1', '4', None)


def test_render_attachments():
    md = render_attachments(_xml())
    assert md.count('## Allegato I.1 – Definizioni di prova') == 1
    i = md.index('## Allegato I.1 –')
    assert md.index('#### Art. 1\n', i) < md.index('#### Art. 2-bis\n', i)
    assert '## Allegato I.13 – Parametri di prova' in md
    j = md.index('## Allegato II.14-bis – Esecuzione di prova')
    assert md.index('#### Art. 2\n', j) > j
    k = md.index('## Allegato II.18\n')
    assert md.index('### Tabella A\n', k) > k
    assert 'INDICE ALLEGATI' not in md
    # Righe del <p> conservate, paragrafi separati da una riga vuota, testo dei tag interni compreso.
    assert '1. Nel codice si intende per:\na) prima lettera di prova;\nb) seconda lettera di prova.\n\n2. Secondo comma' in md
    assert 'Testo modificato di prova.' in md


def test_strip_attachments():
    out = strip_attachments(_xml())
    assert b'<attachments' not in out and b'Allegato I.1' not in out
    assert b'Testo del corpo del codice di prova.' in out


def test_fetch_allegati_separati(monkeypatch):
    monkeypatch.setattr(source, '_throttled', lambda urn, date: (_xml(), NAME))
    md = source.fetch(URN, None)['markdown']
    assert 'Testo del corpo del codice di prova.' in md
    assert '### Allegati' not in md and '\n### Allegato\n' not in md
    assert md.index('Testo del corpo') < md.index('## Allegato I.1 –')
    assert '#### Art. 2-bis' in md
    # Una sola copia degli allegati (niente testo appiattito dalla libreria).
    assert md.count('Il direttore di prova esegue.') == 1


def _doc(name, text):
    return (
        '<attachment><doc name="' + name + '"><mainBody><paragraph><content><p>' + text + '</p></content></paragraph></mainBody></doc></attachment>'
    )


def _act(attachments):
    return (
        '<akomaNtoso xmlns="http://docs.oasis-open.org/legaldocml/ns/akn/3.0"><act><body><article eId="art_1"><num>Art. 1.</num>'
        '<paragraph><content><p>Corpo.</p></content></paragraph></article></body><attachments>' + attachments + '</attachments></act></akomaNtoso>'
    ).encode()


def test_nomi_fuori_schema_mai_scartati():
    xml = _act(
        _doc('Allegato XV', 'Testo XV.')
        + _doc('Allegato A', 'Testo A.')
        + _doc('Allegato 4/2-art. 3', 'Testo 4/2 art 3.')
        + _doc('CODICE CIVILE-art. 1', 'Le leggi.')
        + _doc('CODICE CIVILE-art. 2', 'I regolamenti.')
        + _doc('CODICE CIVILE-art. 314/2', 'Barrato.')
        + _doc('CODICE CIVILE-art. 2409 duodecies.1', 'Punto uno.')
        + _doc('CODICE CIVILE-art. 2545 sexdecies', 'Sedicesimo.')
        + _doc('Disposizioni sulla legge in generale-art. 1', 'Fonti del diritto.')
    )
    md = render_attachments(xml)
    for text in ('Testo XV.', 'Testo A.', 'Testo 4/2 art 3.', 'Le leggi.', 'I regolamenti.', 'Fonti del diritto.'):
        assert md.count(text) == 1, text
    assert '## Allegato XV\n' in md and '## Allegato A\n' in md
    i = md.index('## Allegato 4/2\n')
    assert md.index('#### Art. 3\n', i) > i
    j = md.index('## Allegato CODICE CIVILE\n')
    assert j < md.index('#### Art. 1\n', j) < md.index('#### Art. 2\n', j)
    assert md.count('## Allegato CODICE CIVILE') == 1
    for art in ('314/2', '2409-duodecies.1', '2545-sexdecies'):
        assert '#### Art. ' + art + '\n' in md, art
    assert '## Allegato Disposizioni sulla legge in generale\n' in md


def test_strip_attachments_annidati():
    inner = '<attachments>' + _doc('Allegato I.1-art. 1', 'Interno.') + '</attachments>'
    xml = _act(_doc('Allegato I.2-art. 1', 'Esterno.' + '</p></content></paragraph></mainBody>' + inner + '<mainBody><paragraph><content><p>'))
    out = strip_attachments(xml)
    import xml.etree.ElementTree as ET

    ET.fromstring(out)  # XML ben formato
    assert b'Interno.' not in out and b'Esterno.' not in out and b'Corpo.' in out


def test_tabelle_degli_allegati_con_righe_e_colonne():
    table = ('<table><tr><th><p>Voce</p></th><th><p>Importo</p></th></tr>'
             '<tr><td><p>Lavori</p></td><td><p>10 | 20</p></td></tr><tr><td><p>Servizi</p></td><td/></tr></table>')
    xml = _act('<attachment><doc name="Allegato II.18-Tabella A"><mainBody><paragraph><content><p>Premessa.</p>'
               + table + '</content></paragraph></mainBody></doc></attachment>')
    md = render_attachments(xml)
    assert 'Premessa.\n\n| Voce | Importo |\n| --- | --- |\n| Lavori | 10 \\| 20 |\n| Servizi |  |' in md


def test_parti_non_consecutive_dello_stesso_allegato_un_solo_titolo():
    xml = _act(_doc('Allegato I.1-art. 1', 'Uno.') + _doc('Allegato I.2-art. 1', 'Altro.') + _doc('Allegato I.1-art. 2', 'Due.'))
    md = render_attachments(xml)
    assert md.count('## Allegato I.1') == 1 and md.count('## Allegato I.2') == 1
    i = md.index('## Allegato I.1')
    assert i < md.index('Uno.') < md.index('Due.') < md.index('## Allegato I.2')


def test_titolo_dal_testo_se_manca_nell_indice():
    xml = _act(_doc('Allegati - Allegato I.01 art. 1', '((Allegato I.01\nContratti collettivi\n(Articolo 11, commi 2 e 4) ))\nArticolo 1'))
    assert '## Allegato I.01 – Contratti collettivi\n' in render_attachments(xml)


def test_allegati_illeggibili_resta_il_corpo(monkeypatch):
    import xml.etree.ElementTree as ET

    def broken(_):
        raise ET.ParseError('rotto')

    monkeypatch.setattr(source, '_throttled', lambda urn, date: (_xml(), NAME))
    monkeypatch.setattr(source, 'render_attachments', broken)
    out = source.fetch(URN, None)
    assert 'Testo del corpo del codice di prova.' in out['markdown'] and '## Allegato' not in out['markdown']
    assert out['avvisi'] == ['allegati non leggibili: scaricato solo il testo dell\'atto']
