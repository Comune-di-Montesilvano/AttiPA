import pytest

from app import source


def _atto(tipo, anno, mese, giorno, numero, codice, titolo='Titolo di prova'):
    return {
        'denominazioneAtto': tipo,
        'annoProvvedimento': str(anno),
        'meseProvvedimento': str(mese),
        'giornoProvvedimento': str(giorno),
        'numeroProvvedimento': str(numero),
        'codiceRedazionale': codice,
        'dataGU': '%04d-%02d-%02d' % (anno, mese, giorno),
        'titoloAtto': titolo,
        'descrizioneAtto': '%s %d/%d' % (tipo, numero, anno),
    }


def fake_search(monkeypatch, by_class):
    """`by_class`: classeProvvedimento (None = senza filtro) → atti restituiti. Registra i corpi."""
    calls = []

    def search(body):
        calls.append(body)
        return list(by_class.get(body.get('classeProvvedimento'), []))

    monkeypatch.setattr(source, '_search', search)
    monkeypatch.setattr(source, 'MIN_INTERVAL', 0)
    return calls


D50 = _atto('DECRETO LEGISLATIVO', 2016, 4, 18, 50, '16G00062')
L50 = _atto('LEGGE', 2016, 5, 20, 50, '16G00099')


def test_urn_of():
    a = _atto('DECRETO LEGISLATIVO', 2023, 3, 31, 36, '23G00044')
    assert source.urn_of(a) == 'urn:nir:stato:decreto.legislativo:2023-03-31;36'
    assert source.urn_of({**a, 'denominazioneAtto': 'DECRETO-LEGGE'}).startswith('urn:nir:stato:decreto.legge:')
    assert source.urn_of({**a, 'denominazioneAtto': 'REGIO DECRETO'}).startswith('urn:nir:stato:regio.decreto:')
    assert source.urn_of({**a, 'denominazioneAtto': 'COMUNICATO'}) is None


def test_resolve_per_numero_segna_abrogati(monkeypatch):
    calls = fake_search(monkeypatch, {None: [L50, D50], '3': [D50]})
    out = source.resolve(anno=2016, numero='50')
    assert [c['vigente'] for c in out] == [True, False]
    assert [c['urn'] for c in out] == ['urn:nir:stato:legge:2016-05-20;50', 'urn:nir:stato:decreto.legislativo:2016-04-18;50']
    assert out[1]['codiceRedaz'] == '16G00062' and out[1]['estremi'] and out[1]['titolo']
    assert calls[0]['annoProvvedimento'] == 2016 and calls[0]['numeroProvvedimento'] == '50'
    assert 'classeProvvedimento' not in calls[0] and calls[1]['classeProvvedimento'] == '3'


def test_piu_atti_tutti_i_candidati(monkeypatch):
    atti = [_atto(t, 2020, 1, 5, 1, 'C%d' % i) for i, t in enumerate(('LEGGE', 'DECRETO-LEGGE', 'DECRETO LEGISLATIVO'))]
    fake_search(monkeypatch, {None: atti})
    assert len(source.resolve(anno=2020, numero='1')) == 3


def test_resolve_tipo_filtra_denominazione(monkeypatch):
    calls = fake_search(monkeypatch, {None: [D50], '3': [D50]})
    source.resolve(tipo='decreto.legislativo', anno=2016, numero='50')
    assert calls[0]['denominazioneAtto'] == 'DECRETO LEGISLATIVO'


def test_resolve_per_titolo_massimo_5_vigenti(monkeypatch):
    aggiornati = [_atto('LEGGE', 2000 + i, 1, 1, i + 1, 'A%d' % i) for i in range(4)]
    mai = [_atto('LEGGE', 1990 + i, 1, 1, i + 1, 'B%d' % i) for i in range(4)]
    calls = fake_search(monkeypatch, {'2': aggiornati, '1': mai})
    out = source.resolve(titolo='enti locali')
    assert len(out) == 5 and all(c['vigente'] for c in out)
    assert calls[0]['titoloRicerca'] == 'enti locali' and {c['classeProvvedimento'] for c in calls} == {'1', '2'}


def test_resolve_input_non_valido():
    for kw in ({}, {'titolo': 'a b c d e f g'}, {'titolo': 'x' * 81}, {'anno': 1700, 'numero': '1'},
               {'numero': '5'}, {'anno': 2000, 'numero': '1; drop'}, {'urn': 'urn:nir:stato:legge'},
               {'tipo': 'pippo', 'anno': 2000, 'numero': '1'}):
        with pytest.raises(ValueError):
            source.resolve(**kw)


def test_resolve_da_urn_filtra_giorno_e_mese(monkeypatch):
    altro = _atto('DECRETO LEGISLATIVO', 2016, 9, 1, 50, '16G00200')
    fake_search(monkeypatch, {None: [altro, D50], '3': [D50]})
    out = source.resolve(urn='urn:nir:stato:decreto.legislativo:2016-04-18;50')
    assert len(out) == 1 and out[0]['vigente'] is False


def test_updated_limiti():
    with pytest.raises(source.DateError):
        source.updated('2026-01-10', '2026-01-01')
    with pytest.raises(source.DateError):
        source.updated('2025-01-01', '2026-01-03')


def test_updated(monkeypatch):
    seen = []

    def call(body):
        seen.append(body)
        return [{**D50, 'dataUltimaModifica': '2026-11-30'}, {**D50, 'denominazioneAtto': 'COMUNICATO', 'codiceRedazionale': 'X1', 'dataUltimaModifica': '2026-11-29'}]

    monkeypatch.setattr(source, '_updated_call', call)
    monkeypatch.setattr(source, 'MIN_INTERVAL', 0)
    out = source.updated('2026-11-28', '2026-12-01')
    assert seen[0] == {'dataInizioAggiornamento': '2026-11-28T00:00:00.000Z', 'dataFineAggiornamento': '2026-12-01T23:59:59.999Z'}
    assert out == [
        {'urn': 'urn:nir:stato:decreto.legislativo:2016-04-18;50', 'codiceRedaz': '16G00062', 'dataUltimaModifica': '2026-11-30'},
        {'urn': None, 'codiceRedaz': 'X1', 'dataUltimaModifica': '2026-11-29'},
    ]
