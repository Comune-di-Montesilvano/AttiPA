"""API interna (nessuna porta sull'host): leggi vigenti da Normattiva in Markdown."""
import datetime
import logging

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from app import source

app = FastAPI(title='normattiva-gateway', docs_url=None, redoc_url=None, openapi_url=None)
log = logging.getLogger('normattiva-gateway')


class FetchRequest(BaseModel):
    ref: str = Field(min_length=1, max_length=500)
    date: datetime.date | None = None


@app.get('/health')
def health():
    return {'status': 'ok'}


@app.post('/fetch')
def fetch(req: FetchRequest):
    # Funzione sincrona: FastAPI la esegue in un thread, il lock di source serializza le richieste.
    try:
        return source.fetch(req.ref, req.date.isoformat() if req.date else None)
    except source.DateError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except source.NotFound as e:
        log.warning('fetch %s: Normattiva ha restituito %s', req.ref, e)
        raise HTTPException(status_code=404, detail='atto non trovato su Normattiva (URN di un altro atto)') from e
    except source.Busy as e:
        raise HTTPException(status_code=503, detail='un altro download da Normattiva è in corso: riprovare') from e
    except source.FetchError as e:
        log.warning('fetch %s non riuscito: %s', req.ref, e)
        raise HTTPException(status_code=502, detail='Normattiva non raggiungibile o atto non trovato') from e
