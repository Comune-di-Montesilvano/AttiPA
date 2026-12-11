"""Viste per l'SQL del modello, materializzate in SQLite a ogni ripristino del DB Tinn.

1. Copia in sola lettura delle tabelle Tinn che servono (solo le colonne usate, testi ripuliti come in db.to_json,
   importi grezzi: si arrotonda solo il risultato delle viste, come fa Firebird).
2. Ogni vista di views/*.sql (SQL SQLite sulle tabelle copiate, con le regole di calcolo verificate) diventa una
   tabella con indici; le tabelle copiate si cancellano: nel file restano solo le viste.
3. File nuovo accanto e os.replace: chi legge vede il vecchio o il nuovo, mai uno a metà.
"""
import os
import sqlite3
import threading
import time

from app import db
from app.config import DB_PATH

VIEWS_DIR = os.environ.get('TINN_VIEWS_DIR', os.path.join(os.path.dirname(os.path.dirname(__file__)), 'views'))
VIEWS_DB = os.environ.get('TINN_VIEWS_DB', os.path.join(os.path.dirname(DB_PATH), 'viste.sqlite'))

# Tabella Tinn → colonne copiate.
TABLES = {
    'GFBIPRN1': 'ESERCIZIO, ANNO, TIPO, CAPITOLO, ARTICOLO, DESCRIZIONE, CENTRO_RESP, TITOLO, AC_MISSIONE, AC_PROGRAMMA, '
                'AC_IDPDC, PREV_COMP_RES',
    'GFVASTN1': 'ESERCIZIO, ANNO, TIPO, CAPITOLO, ARTICOLO, IMPORTO',
    'GFPIANOCONTI': 'ESERCIZIO, TIPO, AC_IDPDC, COD_PDC, DES_PDC',
    'GFIMDEN1': 'ESERCIZIO, ANNO, ANNO_CREA, SIGLA, NUMERAZIONE, PROGRESSIVO, CAPITOLO, ARTICOLO, CENTRO_RESP, CREDITORE, '
                'IMPORTO, V_VAR_P, V_VAR_N, ANNULLATO, CODICE_CIG, CODICE_CUP, N_DELIBERA, D_DELIBERA, N_DELIBERA_OC, '
                'D_DELIBERA_OC, TIPO_ESEC, NUMEROPROP, D_INSERIMENTO, DESCRIZIONE',
    'GFPREIMPN1': 'ESER_PRE_IMP, ANNO, TIPO, CAPITOLO, ARTICOLO, IMPORTO, PI_NUMERAZIONE',
    'GFLIQUN1': 'ESERCIZIO, ANNO_CREA, SIGLA, NUMERAZIONE, PROGRESSIVO, IM_ESERCIZIO, IM_ANNO_CREA, IM_SIGLA, '
                'IM_NUMERAZIONE, IM_PROGRESSIVO, N_DELIBERA, D_DELIBERA, CREDITORE, D_INSERIMENTO, DESCRIZIONE, IMPORTO, '
                'ANNULLATO, FA_ESERCIZIO, FA_NUMERO, CODICE_CIG',
    'GFMATEN1': 'ESERCIZIO, PROGRESSIVO, D_EMISSIONE, STATO_MAND, DESCRIZIONE',
    'GFMARIN1': 'ESERCIZIO, PROGRESSIVO, RIGA, CREDITORE, DESCRIZIONE, LI_ANNO_CREA, LI_SIGLA, LI_NUMERAZIONE, '
                'LI_PROGRESSIVO, IMPORTO, RITENUTA, ANNO, TITOLO, CAPITOLO, ARTICOLO',
    'GFPNCGN1': 'ESERCIZIO, NUMERO, NUMERO_DOCUMENTO, DOC_DATA, D_RICEZIONE, PCC_TIPO_DOCUMENTO, TOTALE_DOCUMENTO, '
                'CODICE_CIG, CODICE_CUP, ANAGRAFICA, FE_ID_SDI_S, DESCRIZIONE',
    'GFRIPNC': 'FA_ESERCIZIO, FA_NUMERO, IMPORTO',
    'GFACDEN1': 'ESERCIZIO, ANNO, ANNO_CREA, SIGLA, NUMERAZIONE, PROGRESSIVO, CAPITOLO, ARTICOLO, CREDITORE, IMPORTO, '
                'V_VAR_P, V_VAR_N, ANNULLATO, CODICE_CUP, N_DELIBERA, D_DELIBERA, DESCRIZIONE',
    'GFRETEN1': 'ESERCIZIO, PROGRESSIVO, D_EMISSIONE, STATO_REVERS, DESCRIZIONE',
    'GFRERIN1': 'ESERCIZIO, PROGRESSIVO, RIGA, DEBITORE, DESCRIZIONE, AC_ANNO_CREA, AC_SIGLA, AC_NUMERAZIONE, '
                'AC_PROGRESSIVO, IMPORTO, ANNO, CAPITOLO, ARTICOLO',
    'GFANCON1': 'CODICE, RAGIONE_SOC, PARTITA_IVA, COD_FISCALE, CITTA, PROVINCIA',
}

# Indici delle viste (colonne usate più spesso nei filtri e nei collegamenti).
INDEXES = {
    'CAPITOLI': ['ESERCIZIO, ANNO, TIPO, CAPITOLO, ARTICOLO', 'SETTORE'],
    'IMPEGNI': ['ESERCIZIO, CAPITOLO, ARTICOLO', 'CREDITORE_COD', 'CIG', 'ANNO_CREA, NUMERAZIONE'],
    'LIQUIDAZIONI': ['ESERCIZIO, CAPITOLO, ARTICOLO', 'CREDITORE_COD', 'FATTURA_ESERCIZIO, FATTURA_REGISTRO',
                     'IMP_ESERCIZIO, IMP_ANNO_CREA, IMP_NUMERAZIONE'],
    'MANDATI': ['ESERCIZIO, MANDATO', 'ESERCIZIO, CAPITOLO, ARTICOLO', 'CREDITORE_COD'],
    'FATTURE': ['ESERCIZIO, REGISTRO', 'FORNITORE_COD', 'PARTITA_IVA', 'CIG'],
    'ACCERTAMENTI': ['ESERCIZIO, CAPITOLO, ARTICOLO', 'DEBITORE_COD'],
    'REVERSALI': ['ESERCIZIO, CAPITOLO, ARTICOLO', 'DEBITORE_COD'],
    'ANAGRAFICHE': ['CODICE', 'PARTITA_IVA'],
}

_lock = threading.Lock()


def view_files():
    return sorted(f for f in os.listdir(VIEWS_DIR) if f.endswith('.sql'))


def _sqlite_type(values):
    kinds = {type(v) for v in values if v is not None}
    if kinds <= {int}:
        return 'INTEGER'
    if kinds <= {int, float}:
        return 'REAL'
    return 'TEXT'


TEXT_TYPES = (14, 37)  # CHAR, VARCHAR


def _select(table, cols):
    """Testi come OCTETS: byte WIN1252 grezzi, decodificati da db.to_json (il driver fallisce su byte non mappati)."""
    names = [c.strip() for c in cols.split(',')]
    meta = db.execute(
        'SELECT TRIM(F.RDB$FIELD_NAME), T.RDB$FIELD_TYPE, T.RDB$FIELD_LENGTH FROM RDB$RELATION_FIELDS F '
        'JOIN RDB$FIELDS T ON T.RDB$FIELD_NAME = F.RDB$FIELD_SOURCE WHERE F.RDB$RELATION_NAME = ?', [table], limit=1000)
    types = {r[0]: (r[1], r[2]) for r in meta['rows']}
    parts = []
    for n in names:
        kind, length = types[n]
        parts.append('CAST(%s AS VARCHAR(%d) CHARACTER SET OCTETS) AS %s' % (n, length, n) if kind in TEXT_TYPES else n)
    return 'SELECT %s FROM %s' % (', '.join(parts), table)


def _copy(src_rows, columns, con, table):
    sample = src_rows[:2000]
    types = [_sqlite_type([r[i] for r in sample]) for i in range(len(columns))]
    con.execute('CREATE TABLE %s (%s)' % (table, ', '.join('%s %s' % (c, t) for c, t in zip(columns, types))))
    con.executemany('INSERT INTO %s VALUES (%s)' % (table, ', '.join('?' * len(columns))), src_rows)


def build_views(con):
    """Crea le viste di views/*.sql come tabelle indicizzate e cancella le tabelle copiate; righe per vista."""
    con.create_function('ROUND', 2, db.round_decimal, deterministic=True)
    counts = {}
    for fname in view_files():
        name = fname[:-4].upper()
        with open(os.path.join(VIEWS_DIR, fname), encoding='utf-8') as f:
            body = db.strip_comments(f.read())
        con.execute('CREATE TABLE %s AS %s' % (name, body))
        for i, cols in enumerate(INDEXES.get(name, [])):
            con.execute('CREATE INDEX IX_%s_%d ON %s (%s)' % (name, i, name, cols))
        counts[name] = con.execute('SELECT COUNT(*) FROM %s' % name).fetchone()[0]
    for (table,) in con.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'GF%'").fetchall():
        con.execute('DROP TABLE %s' % table)
    return counts


def build(target=None):
    """Ricostruisce il file delle viste dal DB Tinn ripristinato; restituisce righe per vista."""
    target = target or VIEWS_DB
    with _lock:
        state = db.read_state()
        tmp = target + '.tmp'
        if os.path.exists(tmp):
            os.remove(tmp)
        con = sqlite3.connect(tmp)
        try:
            for table, cols in TABLES.items():
                res = db.execute(_select(table, cols), [], limit=10 ** 8, round_floats=False)
                _copy(res['rows'], res['columns'], con, table)
            counts = build_views(con)
            con.execute('CREATE TABLE INFO_BACKUP (BACKUP_DATE TEXT, RESTORED_AT TEXT, COSTRUITO TEXT)')
            con.execute('INSERT INTO INFO_BACKUP VALUES (?, ?, ?)',
                        (state.get('backup_date'), state.get('restored_at'), time.strftime('%Y-%m-%dT%H:%M:%S')))
            con.commit()
            con.execute('VACUUM')
        finally:
            con.close()
        os.replace(tmp, target)
        return counts


def built_for_current_backup(target=None):
    """True se il file delle viste esiste ed è stato costruito dall'ultimo ripristino."""
    target = target or VIEWS_DB
    if not os.path.exists(target):
        return False
    try:
        con = sqlite3.connect('file:%s?mode=ro' % target, uri=True)
        try:
            (restored,) = con.execute('SELECT RESTORED_AT FROM INFO_BACKUP').fetchone()
        finally:
            con.close()
    except sqlite3.Error:
        return False
    return restored == db.read_state().get('restored_at')


_refresh = None


def _build_logged():
    try:
        build()
    except Exception as e:  # noqa: BLE001 - il thread non deve morire con un traceback
        print('viste non costruite: %s' % type(e).__name__, flush=True)


def refresh_in_background():
    """Viste di un ripristino precedente (app.sync da riga di comando): ricostruzione in un thread, una alla volta;
    intanto si risponde con quelle esistenti."""
    global _refresh
    if (_refresh and _refresh.is_alive()) or not os.path.exists(DB_PATH) or built_for_current_backup():
        return
    _refresh = threading.Thread(target=_build_logged, daemon=True)
    _refresh.start()


def wait_refresh():
    if _refresh:
        _refresh.join()


def ensure():
    """Costruisce le viste se mancano o sono di un ripristino precedente (all'avvio e dopo ogni sync)."""
    if not os.path.exists(DB_PATH) or built_for_current_backup():
        return None
    return build()
