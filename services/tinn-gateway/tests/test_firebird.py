"""Percorso completo sul driver vero: DB Firebird embedded dialect 1, charset NONE."""
import os
import sqlite3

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


def copy_queries(*names):
    import shutil
    for name in names:
        src = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'queries', f'{name}.sql')
        shutil.copy(src, os.path.join(db.QUERIES_DIR, f'{name}.sql'))


def rows(name, **params):
    res = db.run(name, {k: str(v) for k, v in params.items()})
    return [dict(zip(res['columns'], r)) for r in res['rows']]


@pytest.fixture
def spesa_db(tinn_db):
    """Impegni, liquidazioni, mandati e fatture fittizi (schema minimo di Tinn)."""
    from firebird.driver import connect

    copy_queries('impegni_capitolo', 'impegni_cig', 'fatture_fornitore', 'impegni_fornitore', 'liquidazioni_capitolo')
    with connect(tinn_db, user='SYSDBA', charset='NONE') as con:
        for ddl in [
            'CREATE TABLE GFIMDEN1 (ESERCIZIO INTEGER, ANNO INTEGER, ANNO_CREA INTEGER, SIGLA INTEGER, NUMERAZIONE INTEGER,'
            ' PROGRESSIVO INTEGER, CAPITOLO INTEGER, ARTICOLO INTEGER, CREDITORE INTEGER, IMPORTO DOUBLE PRECISION,'
            ' V_VAR_P DOUBLE PRECISION, V_VAR_N DOUBLE PRECISION, ANNULLATO CHAR(1), CODICE_CIG CHAR(10), CODICE_CUP CHAR(15),'
            ' N_DELIBERA INTEGER, D_DELIBERA TIMESTAMP, N_DELIBERA_OC INTEGER, D_DELIBERA_OC TIMESTAMP, DESCRIZIONE VARCHAR(250))',
            'CREATE TABLE GFLIQUN1 (ESERCIZIO INTEGER, ANNO_CREA INTEGER, SIGLA INTEGER, NUMERAZIONE INTEGER, PROGRESSIVO INTEGER,'
            ' IM_ESERCIZIO INTEGER, IM_ANNO_CREA INTEGER, IM_SIGLA INTEGER, IM_NUMERAZIONE INTEGER, IM_PROGRESSIVO INTEGER,'
            ' FA_ESERCIZIO INTEGER, FA_NUMERO INTEGER, CREDITORE INTEGER, IMPORTO DOUBLE PRECISION, ANNULLATO CHAR(1),'
            ' N_DELIBERA INTEGER, D_DELIBERA TIMESTAMP, D_INSERIMENTO TIMESTAMP, DESCRIZIONE VARCHAR(250))',
            'CREATE TABLE GFMATEN1 (ESERCIZIO INTEGER, PROGRESSIVO INTEGER, STATO_MAND CHAR(1), D_EMISSIONE TIMESTAMP)',
            'CREATE TABLE GFMARIN1 (ESERCIZIO INTEGER, PROGRESSIVO INTEGER, LI_ANNO_CREA INTEGER, LI_SIGLA INTEGER,'
            ' LI_NUMERAZIONE INTEGER, LI_PROGRESSIVO INTEGER, IMPORTO DOUBLE PRECISION)',
            'CREATE TABLE GFPNCGN1 (ESERCIZIO INTEGER, NUMERO INTEGER, NUMERO_DOCUMENTO VARCHAR(30), DOC_DATA TIMESTAMP,'
            ' ANAGRAFICA INTEGER, TOTALE_DOCUMENTO DOUBLE PRECISION, PCC_TIPO_DOCUMENTO CHAR(4), CODICE_CIG CHAR(10))',
            'CREATE TABLE GFRIPNC (FA_ESERCIZIO INTEGER, FA_NUMERO INTEGER, IMPORTO DOUBLE PRECISION)',
            'CREATE TABLE GFANCON1 (CODICE INTEGER, RAGIONE_SOC VARCHAR(80), PARTITA_IVA CHAR(11), COD_FISCALE CHAR(16))',
        ]:
            con.execute_immediate(ddl)
        con.commit()
        cur = con.cursor()
        imp = 'INSERT INTO GFIMDEN1 VALUES (?, ?, ?, 1, ?, 1, 100, 0, 7, ?, ?, ?, ?, ?, NULL, 12, ?, 345, ?, ?)'
        d = '2026-03-02 00:00:00'
        # Competenza con variazioni (1000 + 50 - 20), ANNULLATO NULL: resta.
        cur.execute(imp, (2026, 2026, 2026, 10, 1000, 50, 20, 'N', 'CIG0000001', d, d, 'CANONE TELEFONIA'))
        # Residuo 2025 riportato nel 2026 (importo già al netto del liquidato 2025).
        cur.execute(imp, (2026, 2025, 2025, 20, 300, 0, 0, 'N', 'CIG0000002', d, d, 'RESIDUO CANONE'))
        # Pluriennale 2027 e impegno annullato.
        cur.execute(imp, (2026, 2027, 2026, 11, 500, 0, 0, 'N', 'CIG0000001', d, d, 'CANONE 2027'))
        cur.execute(imp, (2026, 2026, 2026, 12, 999, 0, 0, 'A', 'CIG0000001', d, d, 'ANNULLATO'))
        # Stesso numero di 2026/10/1 ma sigla 501 (stipendi): etichetta distinta.
        cur.execute(imp, (2026, 2026, 2026, 10, 70, 0, 0, 'N', 'CIG0000009', d, d, 'STIPENDI'))
        cur.execute('UPDATE GFIMDEN1 SET SIGLA = 501 WHERE CODICE_CIG = ?', ('CIG0000009',))
        liq = 'INSERT INTO GFLIQUN1 VALUES (2026, 2026, 1, ?, 1, 2026, ?, 1, ?, 1, 2026, ?, 7, ?, ?, 88, ?, ?, ?)'
        cur.execute(liq, (1, 2026, 10, 501, 400, 'N', d, '2026-04-01 00:00:00', 'FATTURA 1'))
        cur.execute(liq, (2, 2026, 10, 502, 200, 'A', d, '2026-04-02 00:00:00', 'ANNULLATA'))
        cur.execute(liq, (3, 2025, 20, 503, 100, 'N', d, '2026-04-03 00:00:00', 'RESIDUO'))
        # Liquidazione del 2027 sul residuo dell'impegno 2026/10/1: conta nel liquidato del CIG.
        cur.execute(liq, (4, 2026, 10, 505, 30, 'N', d, '2027-02-01 00:00:00', 'RESIDUO 2027'))
        cur.execute('UPDATE GFLIQUN1 SET ESERCIZIO = 2027, ANNO_CREA = 2027, IM_ESERCIZIO = 2027 WHERE NUMERAZIONE = 4')
        cur.execute("INSERT INTO GFMATEN1 VALUES (2026, 900, 'S', '2026-04-10 00:00:00')")
        cur.execute("INSERT INTO GFMATEN1 VALUES (2026, 901, 'A', '2026-04-11 00:00:00')")
        cur.execute('INSERT INTO GFMARIN1 VALUES (2026, 900, 2026, 1, 1, 1, 400)')
        cur.execute('INSERT INTO GFMARIN1 VALUES (2026, 901, 2026, 1, 3, 1, 100)')
        fat = 'INSERT INTO GFPNCGN1 VALUES (2026, ?, ?, ?, 7, ?, ?, NULL)'
        cur.execute(fat, (501, 'A-1', '2026-03-20 00:00:00', 400, 'TD01'))
        cur.execute(fat, (502, 'A-2', '2026-03-21 00:00:00', 200, 'TD01'))
        cur.execute(fat, (503, 'A-3', '2026-03-22 00:00:00', 100, 'TD01'))
        cur.execute(fat, (504, 'A-4', '2026-03-23 00:00:00', 50, 'TD04'))
        cur.execute('INSERT INTO GFRIPNC VALUES (2026, 502, -50)')
        cur.execute("INSERT INTO GFANCON1 VALUES (7, 'TELEFONIA D''ITALIA SPA', '01234567890', 'RSSMRA80A01H501U')")
        # ANNULLATO NULL (il driver non accetta None su CHAR(1) come parametro): la riga deve restare.
        cur.execute('UPDATE GFIMDEN1 SET ANNULLATO = NULL WHERE NUMERAZIONE = 10')
        cur.execute('UPDATE GFLIQUN1 SET ANNULLATO = NULL WHERE NUMERAZIONE = 3')
        con.commit()
        con.execute_immediate('ALTER TABLE GFIMDEN1 ADD CENTRO_RESP CHAR(10)')
        con.commit()
    return tinn_db


def test_impegni_capitolo_residui_e_liquidato(spesa_db):
    r = rows('impegni_capitolo', ESERCIZIO=2026, CAPITOLO=100, ARTICOLO=0)
    got = [(x['TIPO'], x['IMPEGNO'], x['VALIDO'], x['LIQUIDATO'], x['DA_LIQUIDARE']) for x in r]
    # Competenza prima, poi residui dal più recente, poi pluriennale (il backend taglia le ultime righe).
    assert got == [('C', '2026/10/1', 1030, 400, 630), ('C', '2026/10/1 sigla 501', 70, 0, 70),
                   ('R', '2025/20/1', 300, 100, 200), ('P', '2026/11/1', 500, 0, 500)]
    assert r[0]['CREDITORE'] == "TELEFONIA D'ITALIA SPA" and r[0]['CIG'] == 'CIG0000001'


def test_impegni_cig(spesa_db):
    r = rows('impegni_cig', CIG='cig0000001')
    assert [(x['IMPEGNO'], x['CAP'], x['VALIDO'], x['LIQUIDATO'], x['DET_SETT'], x['DET_RG']) for x in r] == [
        ('2026/10/1', '100/0', 1030, 430, 12, 345)]  # liquidato di tutti gli esercizi


@pytest.mark.parametrize('cerca', ['telefonia', 'TELEFONIA D', '%ITALIA%', '01234567890', 'rssmra80a01h501u', 'X' * 150 + '|'])
def test_impegni_fornitore_nome_parziale_o_partita_iva(spesa_db, cerca):
    """Il modello cerca spesso senza jolly o con la partita IVA: 0 righe sarebbe un falso «nessun precedente»."""
    r = rows('impegni_fornitore', FORNITORE=cerca, DAL=2026)
    expected = [] if cerca.endswith('|') else [(10, 70), (10, 1030)]
    assert sorted((x['NUMERAZIONE'], x['IMPORTO']) for x in r) == expected


@pytest.mark.parametrize('cerca', ['', '  ', 'te', '%'])
def test_fornitore_ricerca_troppo_corta_nessuna_riga(spesa_db, cerca):
    """Un testo vuoto o di 1-2 caratteri non deve restituire tutti i fornitori come «precedenti»."""
    assert rows('impegni_fornitore', FORNITORE=cerca, DAL=2026) == []
    assert rows('fatture_fornitore', FORNITORE=cerca, DAL=2026) == []


@pytest.mark.parametrize('cerca', ['telefonia', '01234567890'])
def test_fatture_fornitore_nome_parziale_o_partita_iva(spesa_db, cerca):
    assert [x['DOCUMENTO'] for x in rows('fatture_fornitore', FORNITORE=cerca, DAL=2026)] == ['A-4', 'A-3', 'A-2', 'A-1']


def test_fatture_fornitore_pagato(spesa_db):
    r = {x['DOCUMENTO']: x for x in rows('fatture_fornitore', FORNITORE='%D\'ITALIA%', DAL=2026)}
    assert list(r) == ['A-4', 'A-3', 'A-2', 'A-1']  # più recenti prima
    assert (r['A-1']['LIQUIDATO'], r['A-1']['PAGATO'], r['A-1']['ULTIMO_MANDATO']) == (400, 400, '2026-04-10')
    assert (r['A-2']['LIQUIDATO'], r['A-2']['PAGATO'], r['A-2']['NOTE_CREDITO']) == (None, None, -50)
    assert (r['A-3']['LIQUIDATO'], r['A-3']['PAGATO']) == (100, None)  # mandato annullato
    assert r['A-4']['TD'] == 'TD04'


def test_liquidazioni_capitolo_pagato(spesa_db):
    r = rows('liquidazioni_capitolo', CAPITOLO=100, ARTICOLO=0, DAL=2026, AL=2026)
    got = [(x['LIQUIDAZIONE'], x['IMPEGNO'], x['IMPORTO'], x['PAGATO'], x['MANDATI'], x['DET_LIQ']) for x in r]
    assert got == [('2026/3/1', '2025/20/1', 100, None, None, 88), ('2026/1/1', '2026/10/1', 400, 400, '900', 88)]


@pytest.fixture
def entrata_db(tinn_db):
    """Accertamenti e reversali fittizi (schema minimo di Tinn)."""
    from firebird.driver import connect

    copy_queries('accertamenti_capitolo', 'reversali_capitolo')
    with connect(tinn_db, user='SYSDBA', charset='NONE') as con:
        for ddl in [
            'CREATE TABLE GFACDEN1 (ESERCIZIO INTEGER, ANNO INTEGER, ANNO_CREA INTEGER, SIGLA INTEGER, NUMERAZIONE INTEGER,'
            ' PROGRESSIVO INTEGER, CAPITOLO INTEGER, ARTICOLO INTEGER, CREDITORE INTEGER, IMPORTO DOUBLE PRECISION,'
            ' V_VAR_P DOUBLE PRECISION, V_VAR_N DOUBLE PRECISION, ANNULLATO CHAR(1), DESCRIZIONE VARCHAR(250))',
            'CREATE TABLE GFRETEN1 (ESERCIZIO INTEGER, PROGRESSIVO INTEGER, STATO_REVERS CHAR(1), D_EMISSIONE TIMESTAMP)',
            'CREATE TABLE GFRERIN1 (ESERCIZIO INTEGER, PROGRESSIVO INTEGER, ANNO INTEGER, CAPITOLO INTEGER, ARTICOLO INTEGER,'
            ' AC_ANNO_CREA INTEGER, AC_SIGLA INTEGER, AC_NUMERAZIONE INTEGER, AC_PROGRESSIVO INTEGER, DEBITORE INTEGER,'
            ' IMPORTO DOUBLE PRECISION, IMP_RISCOSSO DOUBLE PRECISION, DESCRIZIONE VARCHAR(250))',
            'CREATE TABLE GFANCON1 (CODICE INTEGER, RAGIONE_SOC VARCHAR(80))',
        ]:
            con.execute_immediate(ddl)
        con.commit()
        cur = con.cursor()
        acc = 'INSERT INTO GFACDEN1 VALUES (2026, ?, ?, 1, ?, 1, 500, 0, 9, ?, ?, 0, ?, ?)'
        cur.execute(acc, (2026, 2026, 30, 1000, 100, 'N', 'TASSA RIFIUTI 2026'))
        cur.execute(acc, (2025, 2025, 40, 400, 0, 'N', 'TASSA RIFIUTI 2025'))
        cur.execute(acc, (2026, 2026, 31, 999, 0, 'A', 'ANNULLATO'))
        cur.execute("INSERT INTO GFRETEN1 VALUES (2026, 70, 'S', '2026-05-02 00:00:00')")
        cur.execute("INSERT INTO GFRETEN1 VALUES (2026, 71, 'A', '2026-05-03 00:00:00')")
        cur.execute("INSERT INTO GFRETEN1 VALUES (2026, 72, 'S', '2026-06-01 00:00:00')")
        rev = 'INSERT INTO GFRERIN1 VALUES (2026, ?, ?, 500, 0, ?, 1, ?, 1, 9, ?, ?, ?)'
        # IMP_RISCOSSO 0 su reversale emessa: conta IMPORTO.
        cur.execute(rev, (70, 2026, 2026, 30, 250, 0, 'VERSAMENTO F24 TASSA RIFIUTI'))
        cur.execute(rev, (71, 2026, 2026, 30, 600, 600, 'ANNULLATA'))
        cur.execute(rev, (72, 2025, 2025, 40, 150, 150, 'PAGOPA ANNO PRECEDENTE'))
        # Senza descrizione e con debitore assente: con TESTO «%» deve comparire.
        cur.execute("INSERT INTO GFRETEN1 VALUES (2026, 73, 'S', '2026-04-01 00:00:00')")
        cur.execute('INSERT INTO GFRERIN1 VALUES (2026, 73, 2026, 500, 0, 2026, 1, 30, 1, 0, 5, 5, NULL)')
        cur.execute("INSERT INTO GFANCON1 VALUES (9, 'CONTRIBUENTI VARI')")
        cur.execute('UPDATE GFACDEN1 SET ANNULLATO = NULL WHERE NUMERAZIONE = 40')
        cur.execute('UPDATE GFRETEN1 SET STATO_REVERS = NULL WHERE PROGRESSIVO = 72')
        con.commit()
    return tinn_db


def test_accertamenti_capitolo_incassato(entrata_db):
    r = rows('accertamenti_capitolo', ESERCIZIO=2026, CAPITOLO=500, ARTICOLO=0)
    got = [(x['TIPO'], x['ACCERTAMENTO'], x['VALIDO'], x['INCASSATO'], x['DA_INCASSARE']) for x in r]
    assert got == [('C', '2026/30/1', 1100, 255, 845), ('R', '2025/40/1', 400, 150, 250)]
    assert r[0]['DEBITORE'] == 'CONTRIBUENTI VARI'


def test_reversali_capitolo_filtro(entrata_db):
    tutte = rows('reversali_capitolo', ESERCIZIO=2026, CAPITOLO=500, ARTICOLO=0, TESTO='%')
    assert [(x['DATA'], x['REVERSALE'], x['ANNO'], x['ACCERTAMENTO'], x['IMPORTO']) for x in tutte] == [
        ('2026-06-01', 72, 2025, '2025/40/1', 150), ('2026-05-02', 70, 2026, '2026/30/1', 250),
        ('2026-04-01', 73, 2026, '2026/30/1', 5)]
    assert [x['REVERSALE'] for x in rows('reversali_capitolo', ESERCIZIO=2026, CAPITOLO=500, ARTICOLO=0, TESTO='%f24%')] == [70]
    assert len(rows('reversali_capitolo', ESERCIZIO=2026, CAPITOLO=500, ARTICOLO=0, TESTO='%VARI%')) == 2



def test_viste_materializzate_dal_db_firebird(tinn_db, tmp_path, monkeypatch):
    """Copia: testi WIN1252 anche con byte non mappati, importi grezzi; ROUND solo nella vista, come Firebird."""
    from firebird.driver import connect

    from app import materialize

    with connect(tinn_db, user='SYSDBA', charset='NONE') as con:
        cur = con.cursor()
        cur.execute("INSERT INTO T VALUES (2024, '03', 'X' || ASCII_CHAR(157), 39.2975)")
        cur.execute("INSERT INTO T VALUES (2024, '03', 'Y', 39.2975)")
        con.commit()
    views = tmp_path / 'views'
    views.mkdir()
    (views / 'righe.sql').write_text(
        "-- Righe di prova.\n-- Colonne: SETT, DESCR, TOT.\n"
        "SELECT SETT, MIN(DESCR) AS DESCR, ROUND(SUM(IMPORTO), 2) AS TOT FROM T GROUP BY SETT\n", encoding='utf-8')
    monkeypatch.setattr(materialize, 'VIEWS_DIR', str(views))
    monkeypatch.setattr(materialize, 'TABLES', {'T': 'ANNO, SETT, DESCR, IMPORTO'})
    monkeypatch.setattr(db, 'read_state', lambda: {'restored_at': '2026-12-11T04:00:00'})
    target = str(tmp_path / 'viste.sqlite')
    assert materialize.build(target) == {'RIGHE': 3}
    con = sqlite3.connect(target)
    rows = dict((r[0], r[1:]) for r in con.execute('SELECT * FROM RIGHE'))
    assert rows['01'] == ('CAFFÈ', 75.65)
    assert rows['03'] == ('X�', 78.6)  # 78.595: arrotondato sul decimale, non sul double
    assert con.execute('SELECT RESTORED_AT FROM INFO_BACKUP').fetchone() == ('2026-12-11T04:00:00',)
    con.close()
    assert materialize.built_for_current_backup(target)
