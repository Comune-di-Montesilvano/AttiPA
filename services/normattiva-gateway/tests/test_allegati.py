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
