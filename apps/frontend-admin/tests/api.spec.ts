import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  importConfigurazione,
  ApiError,
  SESSION_EXPIRED_EVENT,
  apiBase,
  convertToAct,
  createChat,
  formatDateTime,
  getTinnInfo,
  listConversations,
  login,
  loginErrorMessage,
  revokeToken,
  dequeueMessage,
  enqueueMessage,
  followConversation,
  getRun,
  saveDraft,
  sendMessageStream,
  sendQueueNow,
  stepText,
} from '../src/api';
import { saveSession } from '../src/session';

describe('apiBase', () => {
  it('default /api senza config runtime', () => {
    expect(apiBase(undefined)).toBe('/api');
  });

  it('toglie lo slash finale', () => {
    expect(apiBase({ apiBase: 'http://localhost:8080/', sentryDsn: '', sentryEnvironment: '' })).toBe(
      'http://localhost:8080',
    );
  });
});

describe('formatDateTime', () => {
  it('null → mai', () => {
    expect(formatDateTime(null)).toBe('mai');
  });

  it('data in formato italiano, ora di Roma', () => {
    expect(formatDateTime('2026-11-26T03:54:00Z')).toBe('26/11/26, 04:54');
  });
});

describe('loginErrorMessage', () => {
  it('messaggi per l\'utente', () => {
    expect(loginErrorMessage(new ApiError(401, 'Credenziali non valide'))).toBe('Credenziali non valide');
    expect(loginErrorMessage(new ApiError(401, 'Utente non trovato in Active Directory'))).toBe('Credenziali non valide');
    expect(loginErrorMessage(new ApiError(401, 'Accesso non autorizzato: utente fuori dai gruppi AD di AttiPA'))).toMatch(/gruppi AD/);
    expect(loginErrorMessage(new ApiError(400, 'Username non valido'))).toBe('Username non valido');
    expect(loginErrorMessage(new ApiError(503, 'Active Directory non raggiungibile'))).toBe('Active Directory non raggiungibile');
    expect(loginErrorMessage(new ApiError(500, 'boom'))).toBe('Errore del server (500)');
    expect(loginErrorMessage(new TypeError('Failed to fetch'))).toBe('Server non raggiungibile');
  });
});

/** localStorage e window minimi per l'ambiente node dei test. */
function browser() {
  const data = new Map<string, string>();
  const events: string[] = [];
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
  vi.stubGlobal('window', { __ATTIPA_CONFIG__: undefined, dispatchEvent: (e: Event) => events.push(e.type) });
  return { data, events };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('richieste al backend', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('token della sessione nell\'header Authorization', async () => {
    browser();
    saveSession(localStorage, { token: 'tok', username: 'm', displayName: 'M', role: 'user', expiresAt: Date.now() + 60_000 });
    const fetchMock = vi.fn().mockResolvedValue(json(200, { backupDate: null, restoredAt: null }));
    vi.stubGlobal('fetch', fetchMock);
    await getTinnInfo();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/tinn/info');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer tok');
  });

  it('conversazioni: elenco per tipo, nuova chat, trasforma in atto', async () => {
    browser();
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(json(200, [])));
    vi.stubGlobal('fetch', fetchMock);
    await listConversations('chat');
    await createChat();
    const intervista = { azione: 'revisionare' as const, documenti: [{ tipo: 'determina' as const }] };
    await convertToAct('abc', intervista);
    const calls = fetchMock.mock.calls as [string, RequestInit][];
    expect(calls[0]![0]).toBe('/api/assistant/conversazioni?tipo=chat');
    expect(calls[1]![0]).toBe('/api/assistant/conversazioni');
    expect(calls[1]![1].method).toBe('POST');
    expect(JSON.parse(calls[1]![1].body as string)).toEqual({ tipo: 'chat' });
    expect(calls[2]![0]).toBe('/api/assistant/conversazioni/abc/atto');
    expect(JSON.parse(calls[2]![1].body as string)).toEqual({ intervista });
  });

  it('configurazione: anteprima e import, POST multipart con il file', async () => {
    browser();
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(json(201, { applicato: false })));
    vi.stubGlobal('fetch', fetchMock);
    const file = new File([new Uint8Array([1, 2])], 'conf.json.gz');
    await importConfigurazione(file, true);
    await importConfigurazione(file, false);
    const calls = fetchMock.mock.calls as [string, RequestInit][];
    expect(calls[0]![0]).toBe('/api/fonti/configurazione?anteprima=true');
    expect(calls[1]![0]).toBe('/api/fonti/configurazione');
    expect(calls[1]![1].method).toBe('POST');
    expect((calls[1]![1].body as FormData).get('file')).toBeInstanceOf(File);
    expect(new Headers(calls[1]![1].headers).get('Content-Type')).toBeNull();
  });

  it('revoca token: DELETE con id codificato, 204 senza corpo', async () => {
    browser();
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(revokeToken('a/b')).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/tokens/a%2Fb');
    expect(init.method).toBe('DELETE');
  });

  it('401 con sessione: sessione cancellata ed evento di scadenza', async () => {
    const { data, events } = browser();
    saveSession(localStorage, { token: 'tok', username: 'm', displayName: 'M', role: 'user', expiresAt: Date.now() + 60_000 });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(401, { message: 'Unauthorized' })));
    await expect(getTinnInfo()).rejects.toBeInstanceOf(ApiError);
    expect(data.size).toBe(0);
    expect(events).toEqual([SESSION_EXPIRED_EVENT]);
  });

  it('login: POST JSON senza token, errore tradotto', async () => {
    const { events } = browser();
    const fetchMock = vi.fn().mockResolvedValue(json(401, { message: 'Credenziali non valide' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(login('mario', 'x')).rejects.toThrow('Credenziali non valide');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/auth/login');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ username: 'mario', password: 'x' });
    expect(new Headers(init.headers).get('Authorization')).toBeNull();
    // Senza sessione un 401 non è una scadenza.
    expect(events).toEqual([]);
  });
});

describe('risposta in streaming', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('eventi letti anche spezzati a metà, messaggio finale restituito', async () => {
    browser();
    const enc = new TextEncoder().encode(
      'data: {"tipo":"passo","strumento":"tinn_info","parametri":{}}NLNL' .replace(/NL/g, '\n') +
        'data: {"tipo":"testo","delta":"Ci"}NLNLdata: {"tipo":"testo","delta":"ao"}NLNL'.replace(/NL/g, '\n') +
        'data: {"tipo":"fine","messaggio":{"id":"m1","contenuto":"Ciao"}}NLNL'.replace(/NL/g, '\n'),
    );
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.slice(0, 30));
        c.enqueue(enc.slice(30));
        c.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetchMock);
    const seen: string[] = [];
    const msg = await sendMessageStream('abc', 'ciao', (e) => seen.push(e.tipo === 'testo' ? e.delta : e.tipo));
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/assistant/conversazioni/abc/messaggi/stream');
    expect(seen).toEqual(['passo', 'Ci', 'ao']);
    expect(msg).toMatchObject({ id: 'm1', contenuto: 'Ciao' });
  });

  it('409 prima dello stream → ApiError; evento errore → errore', async () => {
    browser();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(409, { message: 'occupata' })));
    await expect(sendMessageStream('abc', 'x', () => undefined)).rejects.toMatchObject({ status: 409 });
    const sse = new Response('data: {"tipo":"errore","messaggio":"Modello non raggiungibile"}NLNL'.replace(/NL/g, '\n'), {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sse));
    await expect(sendMessageStream('abc', 'x', () => undefined)).rejects.toThrow('Modello non raggiungibile');
  });

  it('canale live: eventi fino alla chiusura (anche fine ed errore passano, il canale resta)', async () => {
    browser();
    const sse = 'data: {"tipo":"coda","coda":[]}NLNLdata: {"tipo":"fine","messaggio":{"id":"m"}}NLNL: pingNLNLdata: {"tipo":"errore","messaggio":"x"}NLNL'.replace(/NL/g, '\n');
    const fetchMock = vi.fn().mockResolvedValue(new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetchMock);
    const seen: string[] = [];
    await followConversation('abc', (e) => seen.push(e.tipo), new AbortController().signal);
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/assistant/conversazioni/abc/live');
    expect(seen).toEqual(['coda', 'fine', 'errore']);
  });

  it('coda e giri: rotte e metodi', async () => {
    browser();
    const fetchMock = vi.fn().mockImplementation(async () => json(200, {}));
    vi.stubGlobal('fetch', fetchMock);
    await enqueueMessage('abc', 'ciao');
    await dequeueMessage('abc', 'q1');
    await sendQueueNow('abc');
    await getRun('abc', 'g1');
    await saveDraft('abc', 'in scrittura');
    expect(fetchMock.mock.calls.map((c) => [c[0], (c[1] as RequestInit | undefined)?.method ?? 'GET'])).toEqual([
      ['/api/assistant/conversazioni/abc/coda', 'POST'],
      ['/api/assistant/conversazioni/abc/coda/q1', 'DELETE'],
      ['/api/assistant/conversazioni/abc/coda/invia-subito', 'POST'],
      ['/api/assistant/conversazioni/abc/giri/g1', 'GET'],
      ['/api/assistant/conversazioni/abc/bozza', 'PUT'],
    ]);
    expect(JSON.parse((fetchMock.mock.calls[4]![1] as RequestInit).body as string)).toEqual({ testo: 'in scrittura' });
    expect(JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string)).toEqual({ testo: 'ciao' });
  });

  it('passo leggibile: strumento e parametri in breve', () => {
    expect(stepText({ strumento: 'tinn_cerca_capitoli', parametri: { ANNO: 2026, TESTO: 'TELEVIS|ATTREZZ' } })).toBe(
      'tinn_cerca_capitoli: ANNO=2026, TESTO=TELEVIS|ATTREZZ',
    );
    expect(stepText({ strumento: 'tinn_info', parametri: {} })).toBe('tinn_info');
    expect(stepText({ strumento: 'x', parametri: { T: 'a'.repeat(200) } }).length).toBeLessThanOrEqual(124);
  });

  it('CRLF ok; stream troncato → «Risposta interrotta»', async () => {
    browser();
    const sse = (t: string) => new Response(t, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sse('data: {"tipo":"fine","messaggio":{"id":"m"}}CRCR'.replace(/CR/g, '\r\n'))));
    await expect(sendMessageStream('a', 'x', () => undefined)).resolves.toMatchObject({ id: 'm' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sse('data: {"tipo":"testo","de')));
    await expect(sendMessageStream('a', 'x', () => undefined)).rejects.toThrow('Risposta interrotta');
  });
});
