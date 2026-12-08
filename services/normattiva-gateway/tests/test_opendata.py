"""Download dalle API Open Data di Normattiva con una sessione HTTP finta (nessuna rete)."""
import io
import json
import time
import zipfile

import pytest

from app import source
from app.source import api_urn, export_body, pick_version

BASE = source.API_BASE
URN = 'urn:nir:stato:decreto.legislativo:2023-03-31;36'
TOKEN = '2df7612e-fbbc-4204-bfe6-54b1212b12ca'
FOLDER_ID = 'DECRETO LEGISLATIVO_20230331_36'
FOLDER = FOLDER_ID + '/'
ATTO = {'tipoProvvedimentoCodice': 'PLL', 'giornoProvvedimento': 31, 'meseProvvedimento': 3,
        'annoProvvedimento': 2023, 'numeroProvvedimento': 36, 'titolo': 'DECRETO LEGISLATIVO 31 marzo 2023, n. 36',
        'tipoProvvedimentoDescrizione': 'DECRETO LEGISLATIVO'}
MULTI = [FOLDER + '2023-03-31_23G00044_ORIGINALE_V0.xml',
         FOLDER + '2023-03-31_23G00044_VIGENZA_2023-05-30_V1.xml',
         FOLDER + '2023-03-31_23G00044_VIGENZA_2026-08-26_V19.xml',
         FOLDER + '2023-03-31_23G00044_VIGENZA_2024-12-31_V9.xml']


def test_api_urn():
    assert api_urn(URN) == URN
    assert api_urn('urn:nir:stato:regio.decreto:1942-03-16;262:2') == 'urn:nir:stato:regio.decreto:1942-03-16;262'


def test_export_body_vigente_senza_data_o_data_non_passata():
    for date in (None, '2026-11-30', '2027-01-01'):
        b = export_body(ATTO, date, '2026-11-30')
        assert b['formato'] == 'AKN' and b['tipoRicerca'] == 'A' and b['richiestaExport'] == 'V', date
        p = b['parametriRicerca']
        assert p['filtriMap'] == {'codice_tipo_provvedimento': 'PLL'}
        assert (p['numeroProvvedimento'], p['annoProvvedimento'], p['meseProvvedimento'], p['giornoProvvedimento']) == \
            (36, 2023, 3, 31)
        assert 'email' not in b


def test_export_body_data_passata_multivigente():
    assert export_body(ATTO, '2025-01-01', '2026-11-30')['richiestaExport'] == 'M'


def test_pick_version_vigente():
    names = [FOLDER + '2023-03-31_23G00044_VIGENZA_2026-11-30_V0.xml']
    assert pick_version(names, FOLDER_ID, None) == names[0]


def test_pick_version_multivigente():
    assert pick_version(MULTI, FOLDER_ID, '2025-01-01') == MULTI[3]
    assert pick_version(MULTI, FOLDER_ID, '2024-12-31') == MULTI[3]
    assert pick_version(MULTI, FOLDER_ID, '2023-05-29') == MULTI[0]
    assert pick_version(MULTI, FOLDER_ID, '2023-04-01') == MULTI[0]
    assert pick_version(MULTI, FOLDER_ID, '2026-11-30') == MULTI[2]
    assert pick_version(MULTI, FOLDER_ID, None) == MULTI[2]


def test_pick_version_ignora_altri_atti_e_file_estranei():
    other = ['LEGGE_20230331_36/2023-04-01_23G00050_VIGENZA_2026-11-30_V0.xml', FOLDER + 'leggimi.txt',
             FOLDER + '../x.xml']
    assert pick_version(other, FOLDER_ID, None) is None
    assert pick_version(other + MULTI[:1], FOLDER_ID, None) == MULTI[0]
    # La specifica IPZS scrive la cartella senza spazi (DECRETOLEGISLATIVO_20050307_82).
    packed = ['DECRETOLEGISLATIVO_20230331_36/2023-03-31_23G00044_VIGENZA_2026-11-30_V0.xml']
    assert pick_version(packed, FOLDER_ID, None) == packed[0]
    assert source.folder_id(ATTO) == FOLDER_ID


class Resp:
    def __init__(self, status=200, body=None, headers=None, content=b'', pause=0.0):
        self.status_code = status
        self._body = body
        self.headers = headers or {}
        self.content = content
        self.pause = pause
        self.text = body if isinstance(body, str) else json.dumps(body)

    def json(self):
        return self._body if not isinstance(self._body, str) else json.loads(self._body)

    def iter_content(self, chunk_size):
        if self.pause:  # trasferimento lento: tre pezzi con una pausa tra l'uno e l'altro
            step = len(self.content) // 3 + 1
            for i in range(0, len(self.content), step):
                time.sleep(self.pause)
                yield self.content[i:i + step]
            return
        for i in range(0, len(self.content), chunk_size):
            yield self.content[i:i + chunk_size]

    def close(self):
        pass


def zip_of(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        for name, data in files.items():
            z.writestr(name, data)
    return buf.getvalue()


class FakeSession:
    """Risponde come l'API reale; `status` = sequenza di risposte di check-status."""

    def __init__(self, detail=None, status=None, archive=None, nuova=None, pause=0.0, search=None):
        self.detail = detail or Resp(200, {'code': None, 'message': None, 'data': {'atto': None, 'lista': [ATTO, ATTO]}})
        self.status = status or [
            Resp(200, {'stato': 2, 'percentuale': 0.0}),
            Resp(303, {'stato': 3, 'percentuale': 100.0},
                 {'x-ipzs-location': BASE + '/collections/download/collection-asincrona/' + TOKEN}),
        ]
        self.archive = archive if archive is not None else zip_of({MULTI[2]: b'<akomaNtoso/>'})
        self.nuova = nuova or Resp(202, TOKEN)
        self.pause = pause
        self.search = search or []
        self.calls = []
        self.timeouts = []

    def post(self, url, json=None, timeout=None):
        assert timeout
        self.timeouts.append(timeout)
        self.calls.append(('POST', url.removeprefix(BASE), json))
        if url.endswith('/atto/dettaglio-atto-urn'):
            return self.detail
        if url.endswith('/ricerca-asincrona/nuova-ricerca'):
            return self.nuova
        if url.endswith('/ricerca/avanzata'):
            return Resp(200, {'listaAtti': self.search})
        raise AssertionError(url)

    def put(self, url, json=None, timeout=None):
        assert timeout and url.endswith('/ricerca-asincrona/conferma-ricerca') and json == {'token': TOKEN}
        self.timeouts.append(timeout)
        self.calls.append(('PUT', url.removeprefix(BASE), json))
        return Resp(200, {'stato': 1})

    def get(self, url, timeout=None, allow_redirects=True, stream=False):
        assert timeout
        self.timeouts.append(timeout)
        self.calls.append(('GET', url.removeprefix(BASE), None))
        if '/check-status/' in url:
            assert allow_redirects is False
            return self.status.pop(0) if len(self.status) > 1 else self.status[0]
        if '/collections/download/' in url:
            return Resp(200, '', content=self.archive, pause=self.pause)
        raise AssertionError(url)


@pytest.fixture
def fake(monkeypatch):
    monkeypatch.setattr(source, 'POLL_INTERVAL', 0)

    def use(session):
        monkeypatch.setattr(source, '_session', lambda: session)
        return session
    return use


def test_export_flusso_completo(fake):
    s = fake(FakeSession())
    xml, name = source._export(URN, '2026-11-30')
    assert xml == b'<akomaNtoso/>' and name == MULTI[2]
    assert [c[:2] for c in s.calls] == [
        ('POST', '/atto/dettaglio-atto-urn'), ('POST', '/ricerca-asincrona/nuova-ricerca'),
        ('PUT', '/ricerca-asincrona/conferma-ricerca'), ('GET', '/ricerca-asincrona/check-status/' + TOKEN),
        ('GET', '/ricerca-asincrona/check-status/' + TOKEN),
        ('GET', '/collections/download/collection-asincrona/' + TOKEN)]
    assert s.calls[0][2] == {'urn': URN}


def test_export_richiesta_per_data_passata_e_per_oggi(fake, monkeypatch):
    monkeypatch.setattr(source, 'today', lambda: '2026-12-01')
    s = fake(FakeSession())
    source._export(URN, '2026-11-30')
    assert s.calls[1][2] == export_body(ATTO, '2026-11-30', '2026-12-01')
    assert s.calls[1][2]['richiestaExport'] == 'M' and 'dataVigenza' not in s.calls[1][2]
    s = fake(FakeSession(archive=zip_of({FOLDER + '2023-03-31_23G00044_VIGENZA_2026-12-01_V0.xml': b'<x/>'})))
    source._export(URN, None)
    assert s.calls[1][2]['richiestaExport'] == 'V' and s.calls[1][2]['dataVigenza'] == '2026-12-01'


def test_export_piu_atti_per_lo_stesso_urn_prende_quello_giusto(fake, caplog):
    other = dict(ATTO, giornoProvvedimento=30, numeroProvvedimento=37)
    s = fake(FakeSession(detail=Resp(200, {'data': {'atto': None, 'lista': [other, ATTO]}})))
    with caplog.at_level('WARNING'):
        source._export(URN, '2026-11-30')
    assert s.calls[1][2]['parametriRicerca']['numeroProvvedimento'] == 36
    assert '2 atti' in caplog.text


def test_export_sovraccarico_durante_l_attesa(fake):
    fake(FakeSession(status=[Resp(200, {'stato': 2}), Resp(529, 'Il servizio è sovraccarico')]))
    with pytest.raises(source.FetchError, match='529'):
        source._export(URN, None)


def test_export_303_senza_link_si_ferma_subito(fake):
    s = fake(FakeSession(status=[Resp(303, {'stato': 3}, {})]))
    with pytest.raises(source.FetchError, match='link'):
        source._export(URN, None)
    assert sum('/check-status/' in c[1] for c in s.calls) == 1


def test_export_stato_come_testo(fake, monkeypatch):
    monkeypatch.setattr(source, 'TOTAL_DEADLINE', 3)
    fake(FakeSession(status=[Resp(200, {'stato': '4'})]))
    with pytest.raises(source.FetchError, match='non riuscito'):
        source._export(URN, None)


def test_data_prima_dell_entrata_in_vigore_senza_originale(fake, monkeypatch):
    monkeypatch.setattr(source, 'MIN_INTERVAL', 0)
    fake(FakeSession(archive=zip_of({MULTI[1]: b'<x/>', MULTI[2]: b'<x/>'})))
    with pytest.raises(source.DateError, match='2023-05-30'):
        source.fetch(URN, '2023-04-15')


def test_export_allegato_chiede_l_atto(fake):
    s = fake(FakeSession())
    source._export(URN + ':1', None)
    assert s.calls[0][2] == {'urn': URN}


def test_export_atto_non_trovato_senza_export(fake):
    for detail in (Resp(404, {'code': '404', 'message': 'atto non trovato'}),
                   Resp(400, {'code': '1003', 'message': 'urn assente o non valido'}),
                   Resp(200, {'data': {'atto': None, 'lista': []}})):
        s = fake(FakeSession(detail=detail))
        with pytest.raises(source.NotFound):
            source._export(URN, None)
        assert len(s.calls) == 1


def test_export_errore_o_sovraccarico(fake):
    for st in (4, 5):
        fake(FakeSession(status=[Resp(200, {'stato': st, 'descrizioneErrore': 'x'})]))
        with pytest.raises(source.FetchError):
            source._export(URN, None)
    fake(FakeSession(nuova=Resp(529, 'Il servizio è sovraccarico')))
    with pytest.raises(source.FetchError):
        source._export(URN, None)


def test_export_scadenza(fake, monkeypatch):
    monkeypatch.setattr(source, 'TOTAL_DEADLINE', 0)
    fake(FakeSession(status=[Resp(200, {'stato': 2})]))
    with pytest.raises(source.FetchError, match='tempo'):
        source._export(URN, None)


def test_export_token_o_link_non_validi(fake):
    fake(FakeSession(nuova=Resp(202, '../../x')))
    with pytest.raises(source.FetchError):
        source._export(URN, None)
    fake(FakeSession(status=[Resp(303, {'stato': 3}, {'x-ipzs-location': 'https://evil.example/x.zip'})]))
    with pytest.raises(source.FetchError):
        source._export(URN, None)


def test_export_zip_senza_l_atto_o_troppo_grande(fake, monkeypatch):
    fake(FakeSession(archive=zip_of({'LEGGE_20230331_36/a_VIGENZA_2026-11-30_V0.xml': b'<x/>'})))
    with pytest.raises(source.FetchError):
        source._export(URN, None)
    fake(FakeSession(archive=b'non uno zip'))
    with pytest.raises(source.FetchError):
        source._export(URN, None)
    monkeypatch.setattr(source, 'MAX_ZIP', 10)
    fake(FakeSession())
    with pytest.raises(source.FetchError, match='grande'):
        source._export(URN, None)


def test_meta_dal_nome_del_file():
    assert source.name_meta(MULTI[2]) == {'dataGU': '20230331', 'codiceRedaz': '23G00044', 'dataVigenza': '20260826'}
    assert source.name_meta(MULTI[0]) == {'dataGU': '20230331', 'codiceRedaz': '23G00044', 'dataVigenza': None}


def test_scadenza_totale_gia_passata_nessuna_chiamata(fake):
    s = fake(FakeSession())
    with pytest.raises(source.FetchError, match='tempo'):
        source._export(URN, None, time.monotonic() - 1)
    assert s.calls == []


def test_timeout_delle_chiamate_entro_il_tempo_rimasto(fake):
    s = fake(FakeSession())
    source._export(URN, None, time.monotonic() + 5)
    assert s.timeouts and max(s.timeouts) <= 5


def test_download_lento_oltre_la_scadenza(fake):
    fake(FakeSession(pause=0.2))
    with pytest.raises(source.FetchError, match='tempo'):
        source._export(URN, None, time.monotonic() + 0.3)


def test_zip_letto_senza_copie(fake):
    # Lo ZIP resta in un solo buffer: niente getvalue() che raddoppia la memoria (multivigente ~10 MB).
    s = fake(FakeSession())
    buf = source._read_zip(s, BASE + '/collections/download/collection-asincrona/' + TOKEN, time.monotonic() + 5)
    assert isinstance(buf, io.BytesIO) and buf.tell() == 0


# Risultato di `ricerca/avanzata`: senza codice del tipo, con la denominazione e le date come stringhe.
FOUND = {'denominazioneAtto': 'DECRETO LEGISLATIVO', 'annoProvvedimento': '2023', 'meseProvvedimento': '3',
         'giornoProvvedimento': '31', 'numeroProvvedimento': '36', 'codiceRedazionale': '23G00044'}
OTHER = dict(FOUND, denominazioneAtto='LEGGE', meseProvvedimento='6', giornoProvvedimento='5')


def test_export_dettaglio_in_errore_ripiega_sulla_ricerca(fake):
    # L. 296/2006: dettaglio-atto-urn risponde 500, export e ricerca funzionano (verificato 2026-12-01).
    s = fake(FakeSession(detail=Resp(500, {'message': 'Errore generico della chiamata', 'code': '1000'}),
                         search=[OTHER, FOUND]))
    xml, name = source._export(URN, '2026-11-30')
    assert xml == b'<akomaNtoso/>' and name == MULTI[2]
    assert [c[1] for c in s.calls[:3]] == ['/atto/dettaglio-atto-urn', '/ricerca/avanzata', '/ricerca-asincrona/nuova-ricerca']
    assert s.calls[1][2]['annoProvvedimento'] == 2023 and s.calls[1][2]['numeroProvvedimento'] == '36'
    body = s.calls[2][2]['parametriRicerca']
    assert body['filtriMap'] == {'codice_tipo_provvedimento': 'PLL'}
    assert (body['annoProvvedimento'], body['meseProvvedimento'], body['giornoProvvedimento']) == (2023, 3, 31)


def test_export_dettaglio_in_errore_senza_atto_uguale(fake):
    s = fake(FakeSession(detail=Resp(500, {}), search=[OTHER]))
    with pytest.raises(source.FetchError, match='dettaglio atto: HTTP 500'):
        source._export(URN, None)
    assert [c[1] for c in s.calls] == ['/atto/dettaglio-atto-urn', '/ricerca/avanzata']


def test_export_dettaglio_404_non_ripiega(fake):
    s = fake(FakeSession(detail=Resp(404, {'message': 'non trovato'}), search=[FOUND]))
    with pytest.raises(source.NotFound):
        source._export(URN, None)
    assert [c[1] for c in s.calls] == ['/atto/dettaglio-atto-urn']


def test_codici_tipo_per_tutte_le_denominazioni():
    assert set(source.CODE_BY_DENOMINAZIONE) == set(source.TYPE_BY_DENOMINAZIONE)
