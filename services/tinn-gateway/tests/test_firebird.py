"""Percorso completo sul driver vero: DB Firebird embedded dialect 1, charset NONE."""
import os

import pytest

from app import db

pytestmark = pytest.mark.skipif(not os.path.exists(db.FB_CLIENT), reason='Firebird non installato')


@pytest.fixture
def tinn_db(tmp_path, monkeypatch):
    from firebird.driver import create_database, driver_config

    driver_config.fb_client_library.value = db.FB_CLIENT
    defaults = driver_config.db_defaults
    monkeypatch.setattr(defaults.db_sql_dialect, 'value', 1)
    monkeypatch.setattr(defaults.db_charset, 'value', 'NONE')
    monkeypatch.setattr(defaults.sql_dialect, 'value', 1)
    path = str(tmp_path / 'tinn.fdb')
    with create_database(path, user='SYSDBA', charset='NONE') as con:
        con.execute_immediate('CREATE TABLE T (ANNO INTEGER, SETT CHAR(10), DESCR VARCHAR(40), IMPORTO DOUBLE PRECISION)')
        con.commit()
        cur = con.cursor()
        cur.execute("INSERT INTO T VALUES (2026, '01', 'CAFF' || ASCII_CHAR(200), 75.65000000000001)")
        cur.execute("INSERT INTO T VALUES (2025, '02', 'ALTRO', 1)")
        con.commit()
    queries = tmp_path / 'queries'
    queries.mkdir()
    (queries / 'prova.sql').write_text(
        "-- Query di prova\nSELECT SETT, DESCR, IMPORTO FROM T WHERE ANNO = {ANNO} AND SETT LIKE '{SETTORE}'\n",
        encoding='utf-8')
    monkeypatch.setattr(db, 'DB_PATH', path)
    monkeypatch.setattr(db, 'QUERIES_DIR', str(queries))
    return path


def test_query_su_firebird(tinn_db):
    res = db.run('prova', {'ANNO': '2026', 'SETTORE': '%'})
    assert res == {'columns': ['SETT', 'DESCR', 'IMPORTO'], 'rows': [['01', 'CAFFÈ', 75.65]], 'truncated': False}


def test_parametro_stringa_non_entra_nel_sql(tinn_db):
    res = db.run('prova', {'ANNO': '2026', 'SETTORE': "' OR ''='"})
    assert res['rows'] == []


def test_parametro_piu_lungo_del_campo(tinn_db):
    with pytest.raises(db.QueryError):
        db.run('prova', {'ANNO': '2026', 'SETTORE': 'X' * 11})


def test_limite_righe(tinn_db):
    res = db.run('prova', {'ANNO': '2025', 'SETTORE': '%'}, limit=1)
    assert len(res['rows']) == 1 and res['truncated'] is False


def test_pattern_similar_to_non_valido(tinn_db):
    """Un testo di ricerca malformato è un errore dell'input (400), non del DB."""
    queries = os.path.join(db.QUERIES_DIR, 'simile.sql')
    with open(queries, 'w', encoding='utf-8') as f:
        f.write("-- prova\nSELECT DESCR FROM T WHERE DESCR SIMILAR TO '%(' || CAST('{TESTO}' AS VARCHAR(200)) || ')%'\n")
    assert len(db.run('simile', {'TESTO': 'ALTRO|CAFF'})['rows']) == 2
    with pytest.raises(db.QueryError, match='testo di ricerca non valido'):
        db.run('simile', {'TESTO': 'TELEV('})


@pytest.fixture
def capitoli_db(tinn_db):
    """Schema minimo di Tinn per cerca_capitoli, dati fittizi."""
    from firebird.driver import connect

    import shutil
    for name in ('cerca_capitoli', 'disponibilita_capitolo', 'storia_capitolo'):
        src = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'queries', f'{name}.sql')
        shutil.copy(src, os.path.join(db.QUERIES_DIR, f'{name}.sql'))
    lunga = 'ACQUISTO ARREDI PER SCUOLE ' + 'X' * 110 + ' CAP. E 40000'
    with connect(tinn_db, user='SYSDBA', charset='NONE') as con:
        for ddl in [
            'CREATE TABLE GFBIPRN1 (ESERCIZIO INTEGER, ANNO INTEGER, TIPO CHAR(1), CAPITOLO INTEGER, ARTICOLO INTEGER,'
            ' DESCRIZIONE VARCHAR(250), CENTRO_RESP CHAR(5), TITOLO CHAR(2), AC_IDPDC INTEGER, PREV_COMP_RES DOUBLE PRECISION)',
            'CREATE TABLE GFVASTN1 (ESERCIZIO INTEGER, ANNO INTEGER, TIPO CHAR(1), CAPITOLO INTEGER, ARTICOLO INTEGER, IMPORTO DOUBLE PRECISION)',
            'CREATE TABLE GFIMDEN1 (ESERCIZIO INTEGER, ANNO INTEGER, CAPITOLO INTEGER, ARTICOLO INTEGER, IMPORTO DOUBLE PRECISION,'
            ' V_VAR_P DOUBLE PRECISION, V_VAR_N DOUBLE PRECISION, ANNULLATO CHAR(1), CREDITORE INTEGER, ANNO_CREA INTEGER, NUMERAZIONE INTEGER)',
            'CREATE TABLE GFANCON1 (CODICE INTEGER, RAGIONE_SOC VARCHAR(80))',
            'CREATE TABLE GFPREIMPN1 (ESER_PRE_IMP INTEGER, ANNO INTEGER, TIPO CHAR(1), CAPITOLO INTEGER, ARTICOLO INTEGER,'
            ' IMPORTO DOUBLE PRECISION, PI_NUMERAZIONE INTEGER)',
            'CREATE TABLE GFLIQUN1 (IM_ESERCIZIO INTEGER, IM_ANNO_CREA INTEGER, IM_SIGLA INTEGER, IM_NUMERAZIONE INTEGER,'
            ' IM_PROGRESSIVO INTEGER, ANNULLATO CHAR(1), IMPORTO DOUBLE PRECISION)',
            'CREATE TABLE GFPIANOCONTI (ESERCIZIO INTEGER, TIPO CHAR(1), AC_IDPDC INTEGER, COD_PDC VARCHAR(20), DES_PDC VARCHAR(120))',
        ]:
            con.execute_immediate(ddl)
        con.commit()
        cur = con.cursor()
        cur.execute("INSERT INTO GFBIPRN1 VALUES (2026, 2026, 'S', 100, 0, 'ACQUISTO TELEVISORI SALA', '01', '2', 1, 1000)")
        cur.execute("INSERT INTO GFBIPRN1 VALUES (2026, 2026, 'S', 200, 0, ?, '02', '2', 1, 5000)", (lunga,))
        cur.execute("INSERT INTO GFBIPRN1 VALUES (2026, 2026, 'S', 300, 0, 'MANUTENZIONE STRADE', '05', '1', 2, 9000)")
        cur.execute("INSERT INTO GFVASTN1 VALUES (2026, 2026, 'S', 100, 0, 500)")
        cur.execute("INSERT INTO GFIMDEN1 VALUES (2026, 2026, 100, 0, 200, 0, 0, 'N', 7, 2026, 1)")
        cur.execute("INSERT INTO GFIMDEN1 VALUES (2026, 2026, 100, 0, 999, 0, 0, 'A', 7, 2026, 2)")
        # Pluriennale: riga 2027 del bilancio 2026 (approvato) e bozza del bilancio 2027, diverse.
        cur.execute("INSERT INTO GFBIPRN1 VALUES (2026, 2027, 'S', 100, 0, 'ACQUISTO TELEVISORI SALA', '01', '2', 1, 800)")
        cur.execute("INSERT INTO GFBIPRN1 VALUES (2027, 2027, 'S', 100, 0, 'ACQUISTO TELEVISORI SALA', '01', '2', 1, 300)")
        cur.execute("INSERT INTO GFIMDEN1 VALUES (2026, 2027, 100, 0, 100, 0, 0, 'N', 7, 2026, 3)")
        cur.execute("INSERT INTO GFBIPRN1 VALUES (2025, 2025, 'S', 100, 0, 'ACQUISTO TELEVISORI SALA', '01', '2', 1, 400)")
        cur.execute("INSERT INTO GFANCON1 VALUES (7, 'DITTA PROVA')")
        cur.execute("INSERT INTO GFPIANOCONTI VALUES (2026, 'S', 1, '2.02.01.05.999', 'Attrezzature n.a.c.')")
        cur.execute("INSERT INTO GFPIANOCONTI VALUES (2026, 'S', 2, '1.03.02.09.008', 'Manutenzione strade')")
        con.commit()
        con.execute_immediate('ALTER TABLE GFIMDEN1 ADD SIGLA INTEGER, ADD PROGRESSIVO INTEGER, ADD DESCRIZIONE VARCHAR(250)')
        con.commit()
    return tinn_db


def cerca(testo, anno='2026'):
    res = db.run('cerca_capitoli', {'ESERCIZIO': '2026', 'ANNO': anno, 'TESTO': testo, 'TITOLO': '%', 'SETTORE': '%', 'PDC': '%'})
    return {r[res['columns'].index('CAP')]: dict(zip(res['columns'], r)) for r in res['rows']}


def test_cerca_capitoli_calcoli(capitoli_db):
    tv = cerca('TELEVIS')['100/0']
    assert (tv['ASSESTATO'], tv['IMPEGNATO'], tv['DISPONIBILE'], tv['N_IMP'], tv['ULTIMO_CREDITORE']) == (1500, 200, 1300, 1, 'DITTA PROVA')


def test_cerca_capitoli_anno_successivo_dal_pluriennale(capitoli_db):
    """ANNO 2027 con ESERCIZIO 2026: pluriennale approvato, non la bozza del bilancio 2027."""
    tv = cerca('TELEVIS', '2027')['100/0']
    assert (tv['ASSESTATO'], tv['IMPEGNATO'], tv['DISPONIBILE'], tv['ULTIMO_CREDITORE']) == (800, 100, 700, 'DITTA PROVA')


def test_cerca_capitoli_alternative_vuote_e_spazi(capitoli_db):
    """Un | in coda, doppio o con spazi non deve trovare tutti i capitoli."""
    assert set(cerca('TELEVIS|')) == {'100/0'}
    assert set(cerca('TELEVIS||ARRED')) == {'100/0', '200/0'}
    assert set(cerca(' televis | arred ')) == {'100/0', '200/0'}
    assert set(cerca('%')) == {'100/0', '200/0', '300/0'}


def test_cerca_capitoli_vincolo_oltre_la_descrizione_troncata(capitoli_db):
    caps = cerca('ARRED|TELEVIS')
    assert caps['200/0']['VINCOLATO'] == 'S'
    assert caps['100/0']['VINCOLATO'] is None


def test_disponibilita_capitolo_singolo(capitoli_db):
    """Verifica di un capitolo citato in un atto: competenza, pluriennale, capitolo inesistente."""
    def disp(anno, cap):
        res = db.run('disponibilita_capitolo', {'ESERCIZIO': '2026', 'ANNO': anno, 'CAPITOLO': cap, 'ARTICOLO': '0'})
        return [dict(zip(res['columns'], r)) for r in res['rows']]

    (r,) = disp('2026', '100')
    assert (r['CAP'], r['ASSESTATO'], r['IMPEGNATO'], r['DISPONIBILE']) == ('100/0', 1500, 200, 1300)
    (r,) = disp('2027', '100')
    assert (r['ASSESTATO'], r['IMPEGNATO'], r['DISPONIBILE']) == (800, 100, 700)
    assert disp('2026', '999') == []


def test_storia_capitolo_anni_recenti_prima(capitoli_db):
    """Se il risultato viene accorciato per il modello, l'anno in corso resta in cima."""
    res = db.run('storia_capitolo', {'CAPITOLO': '100', 'ARTICOLO': '0', 'DAL': '2025'})
    anni = [r[res['columns'].index('ANNO')] for r in res['rows']]
    assert anni == sorted(anni, reverse=True) and anni[-1] == 2025
