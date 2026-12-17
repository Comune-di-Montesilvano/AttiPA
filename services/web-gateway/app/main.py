"""API interna (nessuna porta sull'host): ricerca e lettura di pagine dei soli siti ammessi dall'admin."""
import base64
import logging

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from app import safe_fetch, search
from app.domains import Pattern, parse_pattern

app = FastAPI(title='web-gateway', docs_url=None, redoc_url=None, openapi_url=None)
# Mai parole, URL o testo nel log: solo l'esito.
log = logging.getLogger('web-gateway')


class SearchRequest(BaseModel):
    parole: str = Field(min_length=1, max_length=200)
    schemi: list[str] = Field(min_length=1, max_length=100)


class FetchRequest(BaseModel):
    url: str = Field(min_length=9, max_length=2000)
    schemi: list[str] = Field(min_length=1, max_length=100)


def _patterns(schemi: list[str]) -> list[Pattern]:
    try:
        return [parse_pattern(s) for s in schemi]
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@app.get('/health')
def health():
    return {'status': 'ok'}


@app.post('/search')
def do_search(req: SearchRequest):
    patterns = _patterns(req.schemi)
    try:
        return {'risultati': search.search(req.parole, patterns)}
    except search.SearchError as e:
        log.warning('ricerca non riuscita: %s', type(e).__name__)
        raise HTTPException(status_code=502, detail=f'motore di ricerca non disponibile ({e})') from e


@app.post('/fetch')
def do_fetch(req: FetchRequest):
    patterns = _patterns(req.schemi)
    try:
        r = safe_fetch.fetch(req.url, patterns)
    except safe_fetch.Forbidden as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except safe_fetch.TooLarge as e:
        raise HTTPException(status_code=413, detail=str(e)) from e
    except safe_fetch.Unsupported as e:
        raise HTTPException(status_code=415, detail=str(e)) from e
    except safe_fetch.Timeout as e:
        raise HTTPException(status_code=504, detail=str(e)) from e
    except safe_fetch.Upstream as e:
        raise HTTPException(status_code=502, detail=str(e)) from e
    return {'url_finale': r.url_finale, 'content_type': r.content_type, 'dati': base64.b64encode(r.dati).decode(), 'sha256': r.sha256}
