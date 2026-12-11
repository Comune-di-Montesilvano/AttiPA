"""Viste materializzate (regole di calcolo) e SQL del modello su SQLite, con dati fittizi."""
import sqlite3

import pytest
from fastapi.testclient import TestClient

from app import db, materialize, sql
from app.main import app

client = TestClient(app)


def insert(con, table, **values):
    cols = [c.strip() for c in materialize.TABLES[table].split(',')]
    assert set(values) <= set(cols), set(values) - set(cols)
    con.execute('INSERT INTO %s VALUES (%s)' % (table, ', '.join('?' * len(cols))), [values.get(c) for c in cols])


@pytest.fixture
def viste(tmp_path, monkeypatch):
    path = str(tmp_path / 'viste.sqlite')
    con = sqlite3.connect(path)
    for table, cols in materialize.TABLES.items():
        con.execute('CREATE TABLE %s (%s)' % (table, cols))
    s = dict(ESERCIZIO=2026, ANNO=2026)
    insert(con, 'GFBIPRN1', **s, TIPO='S', CAPITOLO=100, ARTICOLO=0, DESCRIZIONE='ACQUISTO PC', CENTRO_RESP='01',
           TITOLO='2', AC_IDPDC=1, PREV_COMP_RES=1000.0)
    insert(con, 'GFBIPRN1', **s, TIPO='S', CAPITOLO=200, ARTICOLO=0, DESCRIZIONE='OPERE CAP. E 40000', CENTRO_RESP='05',
           TITOLO='2', PREV_COMP_RES=5000.0)
    insert(con, 'GFBIPRN1', **s, TIPO='E', CAPITOLO=40000, ARTICOLO=0, DESCRIZIONE='CONTRIBUTO', PREV_COMP_RES=5000.0)
    insert(con, 'GFVASTN1', **s, TIPO='S', CAPITOLO=100, ARTICOLO=0, IMPORTO=500.0)
    insert(con, 'GFPIANOCONTI', ESERCIZIO=2026, TIPO='S', AC_IDPDC=1, COD_PDC='2.02.01.07.000', DES_PDC='Hardware')
    imp = dict(ANNO_CREA=2026, SIGLA=1, PROGRESSIVO=1, CAPITOLO=100, ARTICOLO=0, CREDITORE=7)
    insert(con, 'GFIMDEN1', **s, **imp, NUMERAZIONE=1, IMPORTO=200.0, V_VAR_P=10.0, V_VAR_N=5.0, ANNULLATO='N')
    insert(con, 'GFIMDEN1', **s, **imp, NUMERAZIONE=2, IMPORTO=999.0, ANNULLATO='A')
    insert(con, 'GFPREIMPN1', ESER_PRE_IMP=2026, ANNO=2026, TIPO='S', CAPITOLO=100, ARTICOLO=0, IMPORTO=50.0)
    insert(con, 'GFPREIMPN1', ESER_PRE_IMP=2026, ANNO=2026, TIPO='S', CAPITOLO=100, ARTICOLO=0, IMPORTO=70.0,
           PI_NUMERAZIONE=3)
    liq = dict(ESERCIZIO=2026, ANNO_CREA=2026, SIGLA=1, PROGRESSIVO=1, IM_ESERCIZIO=2026, IM_ANNO_CREA=2026,
               IM_SIGLA=1, IM_NUMERAZIONE=1, IM_PROGRESSIVO=1, CREDITORE=7, FA_ESERCIZIO=2026, FA_NUMERO=5)
    insert(con, 'GFLIQUN1', **liq, NUMERAZIONE=10, IMPORTO=100.0, ANNULLATO='N')
    insert(con, 'GFLIQUN1', **liq, NUMERAZIONE=11, IMPORTO=50.0, ANNULLATO='A')
    insert(con, 'GFMATEN1', ESERCIZIO=2026, PROGRESSIVO=1, D_EMISSIONE='2026-03-01', STATO_MAND='N')
    insert(con, 'GFMATEN1', ESERCIZIO=2026, PROGRESSIVO=2, D_EMISSIONE='2026-03-02', STATO_MAND='A')
    paga = dict(ESERCIZIO=2026, RIGA=1, CREDITORE=7, LI_ANNO_CREA=2026, LI_SIGLA=1, LI_NUMERAZIONE=10, LI_PROGRESSIVO=1,
                ANNO=2026, CAPITOLO=100, ARTICOLO=0)
    insert(con, 'GFMARIN1', **paga, PROGRESSIVO=1, IMPORTO=60.0)
    insert(con, 'GFMARIN1', **paga, PROGRESSIVO=2, IMPORTO=40.0)
    insert(con, 'GFPNCGN1', ESERCIZIO=2026, NUMERO=5, NUMERO_DOCUMENTO='FT 1', TOTALE_DOCUMENTO=122.0, ANAGRAFICA=7)
    insert(con, 'GFANCON1', CODICE=7, RAGIONE_SOC='DITTA PROVA', PARTITA_IVA='01234567890')
    insert(con, 'GFACDEN1', **s, ANNO_CREA=2026, SIGLA=1, NUMERAZIONE=1, PROGRESSIVO=1, CAPITOLO=40000, ARTICOLO=0,
           IMPORTO=5000.0, ANNULLATO='N')
    insert(con, 'GFRETEN1', ESERCIZIO=2026, PROGRESSIVO=1, D_EMISSIONE='2026-04-01', STATO_REVERS='N')
    insert(con, 'GFRETEN1', ESERCIZIO=2026, PROGRESSIVO=2, D_EMISSIONE='2026-04-02', STATO_REVERS='A')
    inc = dict(ESERCIZIO=2026, RIGA=1, AC_ANNO_CREA=2026, AC_SIGLA=1, AC_NUMERAZIONE=1, AC_PROGRESSIVO=1, ANNO=2026,
               CAPITOLO=40000, ARTICOLO=0)
    insert(con, 'GFRERIN1', **inc, PROGRESSIVO=1, IMPORTO=3000.0)
    insert(con, 'GFRERIN1', **inc, PROGRESSIVO=2, IMPORTO=1000.0)
    materialize.build_views(con)
    con.commit()
    con.close()
    monkeypatch.setattr(materialize, 'VIEWS_DB', path)
    return path


def one(text):
    res = sql.run(text)
    assert len(res['rows']) == 1, res
    return dict(zip(res['columns'], res['rows'][0]))


def test_colonne_dichiarate_uguali_alle_vere(viste):
    for view in sql.list_views():
        assert view['description'], view['name']
        assert sql.run('SELECT * FROM %s LIMIT 0' % view['name'])['columns'] == view['columns'], view['name']


def test_tabelle_tinn_cancellate_dopo_le_viste(viste):
    with pytest.raises(db.QueryError, match='no such table'):
        sql.run('SELECT * FROM GFIMDEN1')


def test_capitoli_assestato_impegnato_disponibile(viste):
    r = one("SELECT * FROM CAPITOLI WHERE CAP = '100/0'")
    assert (r['ASSESTATO'], r['IMPEGNATO'], r['PRENOTATO'], r['DISPONIBILE']) == (1500, 205, 50, 1295)
    assert (r['PDC'], r['VINCOLATO'], r['SETTORE']) == ('2.02.01.07.000', None, '01')
    assert one("SELECT VINCOLATO FROM CAPITOLI WHERE CAP = '200/0'")['VINCOLATO'] == 'S'
    e = one("SELECT * FROM CAPITOLI WHERE TIPO = 'E'")
    # Entrata: niente «disponibile» (assestato - accertato è solo da accertare, non denaro spendibile).
    assert (e['ACCERTATO'], e['DA_ACCERTARE'], e['INCASSATO'], e['DISPONIBILE'], e['IMPEGNATO']) == (5000, 0, 3000, None, None)
    assert (r['DA_ACCERTARE'], r['INCASSATO']) == (None, None)


def test_impegni_validi_e_liquidato_senza_annullati(viste):
    r = one('SELECT * FROM IMPEGNI')
    assert (r['NUMERO'], r['TIPO_IMP'], r['VALIDO'], r['LIQUIDATO'], r['DA_LIQUIDARE'], r['CREDITORE']) == (
        '2026/1/1', 'C', 205, 100, 105, 'DITTA PROVA')


def test_liquidazioni_e_fatture_pagato_senza_mandati_annullati(viste):
    r = one('SELECT * FROM LIQUIDAZIONI')
    assert (r['IMPEGNO'], r['CAP'], r['IMPORTO'], r['PAGATO'], r['MANDATI'], r['DATA_MANDATO']) == (
        '2026/1/1', '100/0', 100, 60, '1', '2026-03-01')
    f = one('SELECT * FROM FATTURE')
    assert (f['TOTALE'], f['LIQUIDATO'], f['PAGATO'], f['FORNITORE']) == (122, 100, 60, 'DITTA PROVA')
    assert one('SELECT COUNT(*) AS N FROM MANDATI')['N'] == 1


def test_accertamenti_incassato_senza_reversali_annullate(viste):
    r = one('SELECT * FROM ACCERTAMENTI')
    assert (r['VALIDO'], r['INCASSATO'], r['DA_INCASSARE']) == (5000, 3000, 2000)
    assert one('SELECT COUNT(*) AS N FROM REVERSALI')['N'] == 1


def test_round_decimale_come_firebird():
    assert db.round_decimal(78.595, 2) == 78.6
    assert db.round_decimal(None, 2) is None


def test_sql_aggregato_e_with(viste):
    assert one("WITH X AS (SELECT CAP, DISPONIBILE FROM CAPITOLI WHERE TIPO = 'S') "
               'SELECT ROUND(SUM(DISPONIBILE), 2) AS TOT FROM X')['TOT'] == 6295


@pytest.mark.parametrize('text', [
    "INSERT INTO CAPITOLI (CAP) VALUES ('X')",
    'DELETE FROM CAPITOLI',
    'DROP TABLE CAPITOLI',
    'CREATE TABLE X (A)',
    "ATTACH DATABASE '/tmp/x.sqlite' AS X",
    'PRAGMA table_info(CAPITOLI)',
    'SELECT * FROM CAPITOLI; DELETE FROM CAPITOLI',
    'WITH RECURSIVE R(N) AS (SELECT 1 UNION ALL SELECT N + 1 FROM R) SELECT N FROM R',
    'SELECT * FROM sqlite_master',
    '',
    'SELECT 1 FROM CAPITOLI WHERE ' + 'X' * 9000,
])
def test_sql_rifiutato(viste, text):
    with pytest.raises(db.QueryError):
        sql.run(text)
    assert one('SELECT COUNT(*) AS N FROM CAPITOLI')['N'] == 3


def test_tempo_massimo(viste, monkeypatch):
    monkeypatch.setattr(sql, 'PROGRESS_STEPS', 1)
    with pytest.raises(db.QueryError, match='tempo massimo'):
        sql.run('SELECT COUNT(*) FROM CAPITOLI A, CAPITOLI B, CAPITOLI C', timeout=-1)


def test_limite_righe(viste):
    res = sql.run('SELECT CAP FROM CAPITOLI ORDER BY CAP', limit=2)
    assert res['rows'] == [['100/0'], ['200/0']] and res['truncated'] is True


def test_viste_aggiornate_solo_se_cambia_il_ripristino(viste, monkeypatch):
    monkeypatch.setattr(db, 'read_state', lambda: {'restored_at': '2026-12-11T04:00:00'})
    assert materialize.built_for_current_backup() is False  # file senza INFO_BACKUP
    con = sqlite3.connect(viste)
    con.execute('CREATE TABLE INFO_BACKUP (BACKUP_DATE TEXT, RESTORED_AT TEXT, COSTRUITO TEXT)')
    con.execute("INSERT INTO INFO_BACKUP VALUES (NULL, '2026-12-11T04:00:00', NULL)")
    con.commit()
    con.close()
    assert materialize.built_for_current_backup() is True
    monkeypatch.setattr(db, 'read_state', lambda: {'restored_at': '2026-12-12T04:00:00'})
    assert materialize.built_for_current_backup() is False


def test_endpoint_sql(viste):
    assert client.post('/sql', json={'sql': "SELECT CAP FROM CAPITOLI WHERE CAP = '100/0'"}).json()['rows'] == [['100/0']]
    res = client.post('/sql', json={'sql': 'DELETE FROM CAPITOLI'})
    assert (res.status_code, res.json()['detail']) == (400, 'solo SELECT sulle viste')


def test_endpoint_sql_viste_assenti(tmp_path, monkeypatch):
    monkeypatch.setattr(materialize, 'VIEWS_DB', str(tmp_path / 'assente.sqlite'))
    assert client.post('/sql', json={'sql': 'SELECT * FROM CAPITOLI'}).status_code == 503


def test_endpoint_viste():
    body = client.get('/views').json()
    assert 'SQLite' in body['dialect']
    assert {'CAPITOLI', 'IMPEGNI', 'LIQUIDAZIONI', 'MANDATI', 'FATTURE', 'ACCERTAMENTI', 'REVERSALI', 'ANAGRAFICHE'} == {
        v['name'] for v in body['views']}


def test_viste_di_un_ripristino_precedente_ricostruite_in_background(viste, monkeypatch):
    """Dopo un app.sync da riga di comando la prima /sql avvia la ricostruzione e risponde con le viste esistenti."""
    built = []
    monkeypatch.setattr(db, 'read_state', lambda: {'restored_at': '2026-12-12T04:00:00'})
    monkeypatch.setattr(materialize, 'DB_PATH', viste)
    monkeypatch.setattr(materialize, 'build', lambda target=None: built.append(target))
    assert one('SELECT COUNT(*) AS N FROM CAPITOLI')['N'] == 3
    materialize.wait_refresh()
    assert built == [None]



def test_sync_da_riga_di_comando_non_apre_il_db_per_le_viste(tmp_path, monkeypatch):
    from app import sync

    fbk = tmp_path / 'backup.fbk'
    fbk.write_bytes(b'x')
    monkeypatch.setattr(sync, 'TMP', str(tmp_path / 'tmp'))
    monkeypatch.setattr(sync, 'DB_PATH', str(tmp_path / 'tinn.fdb'))
    monkeypatch.setattr(sync, 'STATE_PATH', str(tmp_path / 'state.json'))
    monkeypatch.setattr(sync, 'restore', lambda src, dest: open(dest, 'wb').close())
    monkeypatch.setattr(materialize, 'ensure', lambda: pytest.fail('viste costruite fuori dal server'))
    assert sync.main(['--fbk', str(fbk)]) == 0
    assert (tmp_path / 'tinn.fdb').exists()
