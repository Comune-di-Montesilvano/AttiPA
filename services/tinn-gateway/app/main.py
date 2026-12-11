"""API interna (nessuna porta sull'host) sul DB Tinn in sola lettura."""
import os
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from app import db, scheduler, sql, sync


@asynccontextmanager
async def lifespan(_app):
    hour = os.environ.get('TINN_SYNC_HOUR', '').strip()
    if hour.isdigit():
        threading.Thread(target=scheduler.loop, args=(int(hour),), daemon=True).start()
    threading.Thread(target=sync.build_views, daemon=True).start()
    yield


app = FastAPI(title='tinn-gateway', docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


class SqlRequest(BaseModel):
    sql: str = Field(max_length=8000)
    limit: int = Field(default=1000, ge=1, le=5000)


class QueryRequest(BaseModel):
    params: dict[str, str | int | float] = Field(default_factory=dict)
    limit: int = Field(default=1000, ge=1, le=5000)


@app.get('/health')
def health():
    return {'status': 'ok'}


@app.get('/info')
def info():
    state = db.read_state()
    return {'backup_date': state.get('backup_date'), 'restored_at': state.get('restored_at')}


@app.get('/queries')
def queries():
    return db.list_queries()


@app.post('/queries/{name}')
def run_query(name: str, req: QueryRequest):
    try:
        return db.run(name, req.params, req.limit)
    except db.QueryError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except db.DbMissing as e:
        raise HTTPException(status_code=503, detail=str(e)) from e



@app.get('/views')
def views():
    return {'dialect': sql.DIALECT, 'views': sql.list_views()}


@app.post('/sql')
def run_sql(req: SqlRequest):
    try:
        return sql.run(req.sql, req.limit)
    except db.QueryError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except db.DbMissing as e:
        raise HTTPException(status_code=503, detail=str(e)) from e
