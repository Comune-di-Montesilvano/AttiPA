import pytest

from app.domains import host_allowed, parse_pattern, site_filters


@pytest.mark.parametrize('raw', ['*', '*.it', '10.0.0.1', '::1', 'localhost', 'gov.it:443', 'gov.it/x', '', 'https://gov.it', '*.*.gov.it', 'gov..it'])
def test_schemi_rifiutati(raw):
    with pytest.raises(ValueError):
        parse_pattern(raw)


def test_schemi_normalizzati():
    assert parse_pattern('AGID.gov.it').domain == 'agid.gov.it'
    assert parse_pattern(' *.gov.it ').wildcard is True
    assert parse_pattern('università.it').domain == 'xn--universit-y1a.it'


def test_corrispondenza_host():
    gov = [parse_pattern('*.gov.it')]
    assert host_allowed('mef.gov.it', gov)
    assert host_allowed('gov.it', gov)
    assert host_allowed('MEF.GOV.IT.', gov)
    assert not host_allowed('falsogov.it', gov)
    assert not host_allowed('gov.it.esempio.com', gov)
    exact = [parse_pattern('agid.gov.it')]
    assert host_allowed('agid.gov.it', exact)
    assert not host_allowed('www.agid.gov.it', exact)


def test_filtri_site():
    assert site_filters([parse_pattern('*.gov.it'), parse_pattern('docs.italia.it')]) == ['gov.it', 'docs.italia.it']
