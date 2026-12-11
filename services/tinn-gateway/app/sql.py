"""SQL di sola lettura scritto dal modello, sulle viste materializzate (materialize.py, file SQLite).

Le viste applicano le regole di calcolo verificate (importo valido, annullati esclusi, pagato e incassato dagli
importi dei mandati e delle reversali non annullati…): il modello non vede le tabelle Tinn. Il file si apre in sola
lettura; un authorizer ammette solo lettura di tabelle e funzioni (niente ATTACH, PRAGMA, scritture) e un progress
handler interrompe le query oltre il tempo massimo.
"""
import os
import re
import sqlite3
import time

from app import db, materialize

TIMEOUT_SECONDS = int(os.environ.get('TINN_SQL_TIMEOUT', '30'))
MAX_SQL = 8000
PROGRESS_STEPS = 10000
DIALECT = ('SQLite: LIKE senza distinzione maiuscole, || concatena, LIMIT n, date come testo AAAA-MM-GG '
           '(strftime, substr), ROUND(x, 2) decimale. Una sola SELECT (anche WITH).')

COLUMNS = re.compile(r'^Colonne:\s*(.*)$', re.IGNORECASE)
ALLOWED = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION}


def _read_view(fname):
    with open(os.path.join(materialize.VIEWS_DIR, fname), encoding='utf-8') as f:
        text = f.read()
    comment = [line[2:].strip() for line in text.splitlines() if line.startswith('--')]
    columns, description = [], []
    for line in comment:
        m = COLUMNS.match(line)
        if m:
            columns.extend(c.strip().rstrip('.') for c in m.group(1).split(',') if c.strip())
        elif columns:
            columns.extend(c.strip().rstrip('.') for c in line.split(',') if c.strip())
        else:
            description.append(line)
    return {'name': fname[:-4].upper(), 'description': '\n'.join(description), 'columns': columns}


def list_views():
    """Nome, descrizione e colonne di ogni vista."""
    return [_read_view(f) for f in materialize.view_files()]


def _authorizer(names):
    """Solo SELECT, funzioni e lettura delle viste (non sqlite_master né INFO_BACKUP)."""
    def authorize(action, arg1, *_args):
        if action not in ALLOWED or (action == sqlite3.SQLITE_READ and (arg1 or '').upper() not in names):
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK
    return authorize


def run(text, limit=1000, timeout=None):
    text = (text or '').strip()
    if not text:
        raise db.QueryError('SQL vuoto')
    if len(text) > MAX_SQL:
        raise db.QueryError('SQL troppo lungo')
    if not os.path.exists(materialize.VIEWS_DB):
        raise db.DbMissing('viste non ancora costruite')
    timeout = timeout or TIMEOUT_SECONDS
    con = sqlite3.connect('file:%s?mode=ro' % materialize.VIEWS_DB, uri=True)
    try:
        con.create_function('ROUND', 2, db.round_decimal, deterministic=True)
        con.execute('PRAGMA query_only = 1')
        con.set_authorizer(_authorizer({v['name'] for v in list_views()}))
        deadline = time.monotonic() + timeout
        con.set_progress_handler(lambda: 1 if time.monotonic() > deadline else 0, PROGRESS_STEPS)
        try:
            cur = con.execute(text)
            if cur.description is None:
                raise db.QueryError('solo SELECT')
            columns = [d[0] for d in cur.description]
            rows = [[db.to_json(v) for v in row] for row in cur.fetchmany(limit + 1)]
        except sqlite3.OperationalError as e:
            if 'interrupted' in str(e):
                raise db.QueryError('tempo massimo superato (%d s): restringi con WHERE su ESERCIZIO, CAPITOLO…'
                                    % timeout) from e
            if 'not authorized' in str(e):
                raise db.QueryError('solo SELECT sulle viste') from e
            raise db.QueryError('errore SQL: %s' % e) from e
        except (sqlite3.ProgrammingError, sqlite3.DatabaseError, sqlite3.Warning) as e:
            raise db.QueryError('errore SQL: %s' % e) from e
    finally:
        con.close()
    return {'columns': columns, 'rows': rows[:limit], 'truncated': len(rows) > limit}
