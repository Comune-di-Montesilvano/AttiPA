import pytest
from normattiva2md import convert_xml

from app.source import law_url, parse_ref, relevel

URN = 'urn:nir:stato:decreto.legislativo:2023-03-31;36'
FIXTURE = 'tests/fixtures/dlgs36.xml'


def test_parse_ref():
    assert parse_ref(URN) == URN
    assert parse_ref('https://www.normattiva.it/uri-res/N2Ls?' + URN + '!vig=2025-01-01') == URN
    assert parse_ref(' ' + URN + '~art16bis ') == URN
    for bad in ('http://evil.example/x', 'urn:nir:stato', 'decreto 36/2023', URN + ' OR 1=1',
                'https://evil.example/uri-res/N2Ls?' + URN):
        with pytest.raises(ValueError):
            parse_ref(bad)


def test_law_url():
    assert law_url(URN, None) == 'https://www.normattiva.it/uri-res/N2Ls?' + URN + '!vig='
    assert law_url(URN, '2025-01-01').endswith('!vig=2025-01-01')


def test_relevel_su_fixture():
    md = relevel(convert_xml(FIXTURE, quiet=True, no_notes=True).markdown)
    assert not md.startswith('---')
    assert md.splitlines()[0].startswith('# ')
    assert '#### Art. 1 – Principio del risultato' in md
    assert '#### Art. 2-bis – Fiducia' in md
    assert '\n## Capo I' in md and '((' in md


def test_relevel_titoli_vari():
    md = relevel('# Atto\n\n### Art. 16 bis. - Prova\n\n#### Sezione II\n\n### Art. 3.\n\nTesto # non titolo')
    assert '#### Art. 16-bis – Prova' in md
    assert '### Sezione II' in md
    assert '#### Art. 3\n' in md
    assert 'Testo # non titolo' in md


def test_relevel_suffissi_lunghi_e_articolo_unico():
    md = relevel('# Legge\n\n### Articolo 1-undecies. - Prova\n\n### Art. 3 quaterdecies\n\n### Articolo unico')
    assert '#### Art. 1-undecies – Prova' in md
    assert '#### Art. 3-quaterdecies\n' in md
    assert '#### Art. unico' in md


def test_relevel_formato_reale_della_libreria():
    # Visto sul D.Lgs. 36/2023 scaricato da Normattiva (2026-11-28).
    md = relevel('# Codice\n\n## LIBRO I DEI PRINCIPI PARTE I Titolo I\n\n'
                 '### Articolo 1. - Principio del risultato\n\n### Articolo 6.\n\n### Articolo 16-bis. - Prova')
    assert '#### Art. 1 – Principio del risultato' in md
    assert '#### Art. 6\n' in md
    assert '#### Art. 16-bis – Prova' in md
    assert '## LIBRO I DEI PRINCIPI PARTE I Titolo I' in md


def test_parse_ref_varianti():
    assert parse_ref('URN:NIR:STATO:LEGGE:1990-08-07;241') == 'urn:nir:stato:legge:1990-08-07;241'
    assert parse_ref('https://normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241') == \
        'urn:nir:stato:legge:1990-08-07;241'
    # Codice civile: allegato 2 del R.D. 262/1942.
    assert parse_ref('urn:nir:stato:regio.decreto:1942-03-16;262:2') == 'urn:nir:stato:regio.decreto:1942-03-16;262:2'


def test_relevel_articoli_con_punto():
    md = relevel('# Legge\n\n### Articolo 2-ter.1. - Prova\n\n### Art. 12.1')
    assert '#### Art. 2-ter.1 – Prova' in md
    assert '#### Art. 12.1\n' in md
