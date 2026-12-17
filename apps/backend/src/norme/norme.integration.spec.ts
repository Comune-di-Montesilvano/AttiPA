import 'reflect-metadata';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { NormaSyncStarted, CatalogResponse, AuthResponse, NormaDetail, NormaDraft, NormaPublishResult, NormaSearchResult, NormaSummary, NormaTesto } from '@attipa/shared-types';
import { createTempDatabase, migrateTestDatabase } from '../../vitest.global-setup.js';
import { DataSource } from 'typeorm';
import { CHUNKER_VERSION } from './chunks.js';
import { catalogFor } from './law-catalog.js';
import { todayRome } from './references.js';
import { LawQueueService } from './law-queue.service.js';

/** Legge finta servita dal gateway finto. Testi fittizi. */
interface FakeLaw {
  urn: string;
  title: string;
  markdown: string;
  dataVigenza: string | null;
  sha256: string;
  codiceRedaz?: string;
}

const URN_A = 'urn:nir:stato:legge:2000-01-01;1';
const URN_B = 'urn:nir:stato:legge:2000-01-02;2';
const law = (urn: string, n: string, dataVigenza: string, text = 'Testo della legge.'): FakeLaw => ({
  urn,
  title: `Legge di prova ${n}`,
  markdown: `# Legge di prova ${n}\n\n#### Art. 1 – Oggetto\n\n${text}\n\n#### Art. 2\n\nSecondo articolo.\n`,
  dataVigenza,
  sha256: `${n}${text.length}`.padEnd(64, '0'),
});

/** docgen, normattiva-gateway ed endpoint LLM finti sullo stesso server. */
const fake = {
  laws: new Map<string, FakeLaw>(),
  gatewayDown: new Set<string>(),
  embedDown: false,
  /** Ritardo delle risposte di embedding a un solo testo (domanda di ricerca). */
  queryEmbedDelayMs: 0,
  /** Testi che il modello rifiuta (500) sempre. */
  rejectText: '',
  embedCalls: 0,
  /** `/updated`: atti restituiti e intervalli chiesti. */
  updated: [] as { urn: string | null; codiceRedaz: string; dataUltimaModifica: string }[],
  updatedCalls: [] as { dal: string; al: string }[],
  /** `/resolve` per URN: candidati (assente = nessuno). */
  resolve: new Map<string, { urn: string; estremi: string; titolo: string; codiceRedaz: string; dataGU: string; vigente: boolean }[]>(),
  /** Riferimenti chiesti a `/fetch`. */
  fetched: [] as string[],
  docgenMarkdown: '# Regolamento incentivi\n\n#### Art. 1 – Oggetto\n\nIl fondo incentivi è ripartito.\n\n#### Art. 2\n\nAltro.\n',
};

const body = (req: IncomingMessage): Promise<Buffer> =>
  new Promise((resolve) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => resolve(Buffer.concat(parts)));
  });

/** Vettore deterministico a 4 dimensioni (mai nullo). */
const vector = (text: string): number[] => [/incentiv|compensi tecnici/i.test(text) ? 1 : 0, 1, (text.length % 7) / 7, 0.5];

function fakeServices(): Server {
  return createServer((req, res) => {
    void body(req).then((raw) => {
      res.setHeader('Content-Type', 'application/json');
      const send = (status: number, payload: unknown) => {
        res.statusCode = status;
        res.end(JSON.stringify(payload));
      };
      if (req.url === '/markdown') return send(200, { markdown: fake.docgenMarkdown, warnings: ['1 pagine senza testo'] });
      if (req.url === '/fetch') {
        const { ref } = JSON.parse(raw.toString()) as { ref: string };
        fake.fetched.push(ref);
        if (fake.gatewayDown.has(ref)) return send(503, { detail: 'occupato' });
        const l = fake.laws.get(ref);
        if (!l) return send(404, { detail: 'atto non trovato su Normattiva' });
        return send(200, { ...l, url: `https://www.normattiva.it/uri-res/N2Ls?${l.urn}!vig=`, dataGU: '20000101', codiceRedaz: l.codiceRedaz ?? '000G0001' });
      }
      if (req.url === '/updated') {
        fake.updatedCalls.push(JSON.parse(raw.toString()) as { dal: string; al: string });
        return send(200, { atti: fake.updated });
      }
      if (req.url === '/resolve') {
        const { urn } = JSON.parse(raw.toString()) as { urn?: string };
        return send(200, { candidati: (urn && fake.resolve.get(urn)) || [] });
      }
      if (req.url === '/v1/embeddings') {
        fake.embedCalls++;
        if (fake.embedDown) return send(500, { error: 'giù' });
        const { input } = JSON.parse(raw.toString()) as { input: string[] };
        if (fake.rejectText && input.some((t) => t.includes(fake.rejectText))) return send(500, { error: 'rifiutato' });
        if (input.length === 1 && fake.queryEmbedDelayMs) {
          setTimeout(() => send(200, { data: input.map((t, index) => ({ index, embedding: vector(t) })) }), fake.queryEmbedDelayMs);
          return;
        }
        return send(200, { data: input.map((t, index) => ({ index, embedding: vector(t) })) });
      }
      send(404, {});
    });
  });
}

describe.skipIf(!process.env.DATABASE_URL)('norme: leggi e regolamenti', () => {
  let db: Awaited<ReturnType<typeof createTempDatabase>>;
  let app: INestApplication;
  let services: Server;
  let base: string;
  let admin: string;
  let operator: string;
  let idle: () => Promise<void>;
  let svc: import('./norme.service.js').NormeService;

  const api = async <T>(path: string, token: string, init: RequestInit = {}): Promise<{ status: number; body: T }> => {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  const post = <T>(path: string, token: string, payload?: unknown) =>
    api<T>(path, token, { method: 'POST', ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
  const upload = (token: string, name = 'Regolamento.rtf', documentId?: string, kind?: string) => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('{\\rtf1 prova}')]), name);
    if (documentId) form.append('documentId', documentId);
    if (kind) form.append('kind', kind);
    return api<NormaDraft>('/norme/upload', token, { method: 'POST', body: form });
  };
  const publish = (id: string, validFrom: string) =>
    api(`/norme/versioni/${id}`, admin, { method: 'PUT', body: JSON.stringify({ validFrom }) }).then(() =>
      post<NormaPublishResult>(`/norme/versioni/${id}/pubblica`, admin),
    );

  beforeAll(async () => {
    services = fakeServices();
    await new Promise<void>((r) => services.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(services.address() as AddressInfo).port}`;
    db = await createTempDatabase(process.env.DATABASE_URL!, 'norme');
    await migrateTestDatabase(db.url);
    vi.stubEnv('DATABASE_URL', db.url);
    vi.stubEnv('LDAP_HOST', 'mock');
    vi.stubEnv('JWT_SECRET', 'x'.repeat(64));
    vi.stubEnv('TINN_GATEWAY_URL', 'http://127.0.0.1:9');
    vi.stubEnv('DOCGEN_URL', url);
    vi.stubEnv('NORMATTIVA_GATEWAY_URL', url);
    vi.stubEnv('LLM_BASE_URL', `${url}/v1`);
    vi.stubEnv('LLM_MODEL', 'chat');
    vi.stubEnv('LLM_EMBED_MODEL', 'emb');
    // Mai l'endpoint di embedding del .env di sviluppo: tutto sul server finto.
    vi.stubEnv('LLM_EMBED_BASE_URL', '');
    vi.stubEnv('LLM_EMBED_API_KEY', '');
    vi.stubEnv('NORME_QUERY_EMBED_TIMEOUT_MS', '300');
    const { AppModule } = await import('../app.module.js');
    const { setupApp } = await import('../setup-app.js');
    const { NormeService } = await import('./norme.service.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    setupApp(app as NestExpressApplication);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    const norme = app.get(NormeService);
    idle = () => norme.idle();
    svc = norme;
    // Errori 503 del gateway finto: nuovi tentativi subito.
    app.get(LawQueueService).retryDelaysS = [0, 0];
    const login = async (u: string) =>
      (
        (await (
          await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: u }) })
        ).json()) as AuthResponse
      ).access_token;
    admin = await login('admin');
    operator = await login('operator');
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await new Promise<void>((r) => services?.close(() => r()));
    await db?.drop();
    vi.unstubAllEnvs();
  }, 60000);

  beforeEach(() => {
    fake.embedDown = false;
    fake.queryEmbedDelayMs = 0;
    fake.rejectText = '';
    fake.gatewayDown.clear();
  });

  it('legge da Normattiva: pubblicata subito, chunk con embedding; doppione 409; operator 403', async () => {
    fake.laws.set(URN_A, law(URN_A, 'A', '20260101'));
    expect((await post('/norme/normattiva', operator, { ref: URN_A })).status).toBe(403);
    const r = await post<NormaDetail>('/norme/normattiva', admin, { ref: URN_A });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ kind: 'legge', source: 'normattiva', title: 'Legge di prova A', reference: 'L. 01/01/2000, n. 1', validFrom: '2026-01-01', draft: false });
    expect(r.body.markdown).toContain('#### Art. 1 – Oggetto');
    await idle();
    const d = await api<NormaDetail>(`/norme/${r.body.id}`, operator);
    expect(d.body).toMatchObject({ chunks: 2, embedded: 2 });
    expect((await post('/norme/normattiva', admin, { ref: URN_A })).status).toBe(409);
    expect((await post('/norme/normattiva', admin, { ref: 'urn:nir:stato:legge:1999-01-01;9' })).status).toBe(404);
  });

  it('upload: tipo piano per un documento nuovo; legge rifiutata; nuova versione eredita il tipo', async () => {
    const piano = await upload(admin, 'PIAO.rtf', undefined, 'piano');
    expect(piano.status).toBe(201);
    expect(piano.body.kind).toBe('piano');
    expect((await upload(admin, 'x.rtf', undefined, 'legge')).status).toBe(400);
    const v2 = await upload(admin, 'PIAO2.rtf', piano.body.documentId, 'regolamento');
    expect(v2.status).toBe(201);
    expect(v2.body.kind).toBe('piano');
  });

  it('regolamento: bozza invisibile agli operatori, revisione, pubblicazione', async () => {
    expect((await upload(operator)).status).toBe(403);
    const up = await upload(admin);
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ status: 'draft', kind: 'regolamento', title: 'Regolamento incentivi', validFrom: null, warnings: ['1 pagine senza testo'], articles: ['1', '2'] });
    const doc = up.body.documentId;
    expect((await api<NormaSummary[]>('/norme', operator)).body.some((n) => n.id === doc)).toBe(false);
    expect((await api<NormaSummary[]>('/norme', admin)).body.find((n) => n.id === doc)).toMatchObject({ draft: true, validFrom: null });
    expect((await api(`/norme/${doc}`, operator)).status).toBe(404);
    expect((await api(`/norme/versioni/${up.body.id}`, operator)).status).toBe(403);

    const big = `# Regolamento incentivi\n\n#### Art. 1\n\n${'Testo lungo del regolamento. '.repeat(37_000)}`;
    const put = await api<NormaDraft>(`/norme/versioni/${up.body.id}`, admin, {
      method: 'PUT',
      body: JSON.stringify({ markdown: big, reference: 'DGC n. 1 del 01/01/2025' }),
    });
    expect(put.status).toBe(200);
    expect(put.body.markdown.length).toBeGreaterThan(1_000_000);
    expect((await post(`/norme/versioni/${up.body.id}/pubblica`, admin)).status).toBe(400);
    await api(`/norme/versioni/${up.body.id}`, admin, { method: 'PUT', body: JSON.stringify({ markdown: fake.docgenMarkdown }) });
    const pub = await publish(up.body.id, '2025-01-01');
    expect(pub.status).toBe(201);
    expect(pub.body).toMatchObject({ versionId: up.body.id, chunks: 2 });
    expect((await api(`/norme/versioni/${up.body.id}`, admin, { method: 'PUT', body: JSON.stringify({ markdown: 'x' }) })).status).toBe(409);
    expect((await api(`/norme/versioni/${up.body.id}`, admin, { method: 'DELETE' })).status).toBe(409);
    expect((await api<NormaSummary[]>('/norme', operator)).body.find((n) => n.id === doc)).toMatchObject({ reference: 'DGC n. 1 del 01/01/2025', validFrom: '2025-01-01' });

    // Stessa data di una versione già pubblicata: 409. Bozza cancellabile.
    const dup = await upload(admin, 'v2.docx', doc);
    expect(dup.body.documentId).toBe(doc);
    // In vigore con una bozza nuova in attesa: «bozza» per l'admin, non per l'operatore.
    expect((await api<NormaSummary[]>('/norme', admin)).body.find((n) => n.id === doc)).toMatchObject({ draft: true, validFrom: '2025-01-01' });
    expect((await api<NormaSummary[]>('/norme', operator)).body.find((n) => n.id === doc)).toMatchObject({ draft: false });
    expect((await publish(dup.body.id, '2025-01-01')).status).toBe(409);
    expect((await api(`/norme/versioni/${dup.body.id}`, admin, { method: 'DELETE' })).status).toBe(204);
  });

  it('testo e originale di una versione: bozza solo per gli admin, pubblicata per tutti, archiviata no', async () => {
    const up = await upload(admin, 'Regolamento prova.rtf');
    const testo = (token: string) => api<NormaTesto>(`/norme/versioni/${up.body.id}/testo`, token);
    const originale = (token: string) => fetch(`${base}/norme/versioni/${up.body.id}/originale`, { headers: { Authorization: `Bearer ${token}` } });
    expect((await testo(operator)).status).toBe(404);
    expect((await originale(operator)).status).toBe(404);
    expect((await testo(admin)).body).toMatchObject({ id: up.body.id, status: 'draft', original: { name: 'Regolamento prova.rtf', type: 'rtf' } });

    await publish(up.body.id, '2025-03-01');
    const t = await testo(operator);
    expect(t.status).toBe(200);
    expect(t.body).toMatchObject({ id: up.body.id, documentId: up.body.documentId, status: 'published', validFrom: '2025-03-01', kind: 'regolamento' });
    expect(t.body.markdown).toContain('Il fondo incentivi è ripartito.');
    const f = await originale(operator);
    expect(f.status).toBe(200);
    expect(f.headers.get('content-type')).toContain('application/rtf');
    expect(f.headers.get('content-disposition')).toContain('attachment');
    expect(f.headers.get('content-disposition')).toContain("filename*=UTF-8''Regolamento%20prova.rtf");
    expect(f.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await f.arrayBuffer()).toString()).toBe('{\\rtf1 prova}');

    expect((await post(`/norme/${up.body.documentId}/archivia`, admin)).status).toBe(204);
    expect((await testo(operator)).status).toBe(404);
    expect((await originale(operator)).status).toBe(404);
    expect((await api(`/norme/versioni/00000000-0000-4000-8000-000000000000/testo`, admin)).status).toBe(404);
  });

  it('testo di una versione senza file originale (Normattiva): original null, originale 404', async () => {
    const urn = 'urn:nir:stato:legge:2000-01-09;9';
    fake.laws.set(urn, law(urn, 'T', '20260101'));
    const r = await post<NormaDetail>('/norme/normattiva', admin, { ref: urn });
    const t = await api<NormaTesto>(`/norme/versioni/${r.body.versionId}/testo`, operator);
    expect(t.status).toBe(200);
    expect(t.body.original).toBeNull();
    expect((await fetch(`${base}/norme/versioni/${r.body.versionId}/originale`, { headers: { Authorization: `Bearer ${operator}` } })).status).toBe(404);
    // Fuori dai conteggi dei test di aggiornamento che seguono.
    expect((await post(`/norme/${r.body.id}/archivia`, admin)).status).toBe(204);
  });

  it('solo versioni con vigenza futura: in elenco con la data di inizio', async () => {
    const v = await upload(admin, 'futuro.docx');
    await publish(v.body.id, '2099-01-01');
    const row = (await api<NormaSummary[]>('/norme', operator)).body.find((n) => n.id === v.body.documentId);
    expect(row).toMatchObject({ versionId: null, validFrom: null, nextFrom: '2099-01-01', draft: false });
    expect((await api<NormaDetail>(`/norme/${v.body.documentId}?data=2099-01-01`, operator)).status).toBe(200);
  });

  it('versione vigente alla data', async () => {
    const v1 = await upload(admin);
    await publish(v1.body.id, '2025-01-01');
    const v2 = await upload(admin, 'v2.docx', v1.body.documentId);
    await publish(v2.body.id, '2026-01-01');
    const doc = v1.body.documentId;
    expect((await api<NormaDetail>(`/norme/${doc}?data=2025-06-01`, operator)).body.versionId).toBe(v1.body.id);
    expect((await api<NormaDetail>(`/norme/${doc}`, operator)).body.versionId).toBe(v2.body.id);
    expect((await api(`/norme/${doc}?data=2024-01-01`, operator)).status).toBe(404);
    expect((await api(`/norme/${doc}?data=01/01/2025`, operator)).status).toBe(400);
    const detail = await api<NormaDetail>(`/norme/${doc}`, operator);
    expect(detail.body.versions.map((v) => v.validFrom)).toEqual(['2026-01-01', '2025-01-01']);
  });

  it('endpoint embedding giù: pubblicazione riuscita, ricalcolo dopo', async () => {
    fake.embedDown = true;
    const v = await upload(admin);
    expect((await publish(v.body.id, '2025-03-01')).status).toBe(201);
    await idle();
    expect((await api<NormaDetail>(`/norme/${v.body.documentId}`, operator)).body).toMatchObject({ chunks: 2, embedded: 0 });
    fake.embedDown = false;
    const r = await post<{ chunks: number }>('/norme/embedding/ricalcola', admin);
    expect(r.status).toBe(201);
    expect(r.body.chunks).toBeGreaterThanOrEqual(2);
    await idle();
    expect((await api<NormaDetail>(`/norme/${v.body.documentId}`, operator)).body).toMatchObject({ chunks: 2, embedded: 2 });
  });

  it('aggiornamento: testo nuovo → versione nuova; stessa data → versione aggiornata; errore di una legge non ferma le altre', async () => {
    fake.laws.set(URN_B, law(URN_B, 'B', '20260101'));
    const b = await post<NormaDetail>('/norme/normattiva', admin, { ref: URN_B });
    const a = (await api<NormaSummary[]>('/norme?kind=legge', admin)).body.find((n) => n.title === 'Legge di prova A')!;

    // Stesso testo, data diversa: niente di nuovo.
    fake.laws.set(URN_A, law(URN_A, 'A', '20260301'));
    fake.laws.set(URN_B, law(URN_B, 'B', '20260301'));
    let s = await svc.syncNormattiva({ tutte: true });
    expect(s).toEqual({ checked: 2, updated: 0, errors: [] });

    // A cambia testo; B non raggiungibile.
    fake.laws.set(URN_A, law(URN_A, 'A', '20260301', 'Testo modificato dalla legge di bilancio.'));
    fake.gatewayDown.add(URN_B);
    s = await svc.syncNormattiva({ tutte: true });
    expect(s).toMatchObject({ checked: 2, updated: 1, errors: [{ title: 'Legge di prova B' }] });
    let d = await api<NormaDetail>(`/norme/${a.id}`, operator);
    expect(d.body.validFrom).toBe('2026-03-01');
    expect(d.body.versions).toHaveLength(2);
    expect(d.body.markdown).toContain('Testo modificato');

    // Correzione nello stesso giorno: la versione del 01/03 si aggiorna, nessuna versione nuova.
    fake.laws.set(URN_A, law(URN_A, 'A', '20260301', 'Testo corretto nello stesso giorno.'));
    s = await svc.syncNormattiva({ tutte: true });
    expect(s.updated).toBe(1);
    d = await api<NormaDetail>(`/norme/${a.id}`, operator);
    expect(d.body.versions).toHaveLength(2);
    expect(d.body.markdown).toContain('Testo corretto');
    expect((await api<NormaDetail>(`/norme/${a.id}?data=2026-02-01`, operator)).body.markdown).toContain('Testo della legge.');
    expect(b.status).toBe(201);
  });

  it('turno giornaliero: una sola istanza lo prende, il giorno dopo di nuovo libero', async () => {
    await app.get(DataSource).query(`DELETE FROM app_settings WHERE key LIKE 'normattiva.turno.%'`);
    const [a, b] = await Promise.all([svc.claimTurn('aggiornamento', '2026-05-01'), svc.claimTurn('aggiornamento', '2026-05-01')]);
    expect([a, b].sort()).toEqual([false, true]);
    expect(await svc.claimTurn('abrogazioni', '2026-05-01')).toBe(true);
    expect(await svc.claimTurn('aggiornamento', '2026-05-02')).toBe(true);
  });

  it('aggiornamento con data di vigenza anteriore all\'ultima versione: si aggiorna quella, niente versione coperta', async () => {
    // Leggi importate prima delle API Open Data: valid_from = giorno del download, successivo all'inizio vero.
    const urn = 'urn:nir:stato:legge:2019-05-05;55';
    fake.laws.set(urn, law(urn, 'Vigenza', '20261128'));
    const c = (await post<NormaDetail>('/norme/normattiva', admin, { ref: urn })).body;
    expect(c.validFrom).toBe('2026-11-28');

    fake.laws.set(urn, law(urn, 'Vigenza', '20261007', 'Testo con la data di vigenza vera.'));
    const s = await svc.syncNormattiva({ tutte: true });
    expect(s.errors).toEqual([]);
    const d = (await api<NormaDetail>(`/norme/${c.id}`, operator)).body;
    expect(d.versions).toHaveLength(1);
    expect(d.validFrom).toBe('2026-11-28');
    expect(d.markdown).toContain('data di vigenza vera');

    // Versione successiva vera: nuova versione dalla sua data.
    fake.laws.set(urn, law(urn, 'Vigenza', '20261215', 'Testo modificato a dicembre.'));
    await svc.syncNormattiva({ tutte: true });
    const e = (await api<NormaDetail>(`/norme/${c.id}?data=2026-12-31`, operator)).body;
    expect(e.versions).toHaveLength(2);
    expect(e.markdown).toContain('modificato a dicembre');
  });

  it('data di vigenza non nota al download: valid_from di oggi, corretto quando Normattiva la indica', async () => {
    const urn = 'urn:nir:stato:legge:2019-06-06;66';
    fake.laws.set(urn, { ...law(urn, 'Stimata', '20250101'), dataVigenza: null });
    const c = (await post<NormaDetail>('/norme/normattiva', admin, { ref: urn })).body;
    expect(c.validFrom).toBe(todayRome());
    // Stesso testo, ora con la data: corretto l'inizio, nessuna versione nuova.
    fake.laws.set(urn, law(urn, 'Stimata', '20250101'));
    await svc.syncNormattiva({ tutte: true });
    const d = (await api<NormaDetail>(`/norme/${c.id}`, operator)).body;
    expect(d.versions).toHaveLength(1);
    expect(d.validFrom).toBe('2025-01-01');
    // Data ormai nota: una data diversa con lo stesso testo non la sposta più.
    fake.laws.set(urn, law(urn, 'Stimata', '20240101'));
    await svc.syncNormattiva({ tutte: true });
    expect((await api<NormaDetail>(`/norme/${c.id}`, operator)).body.validFrom).toBe('2025-01-01');
  });

  it('ricerca: parole, significato, vigenza, tipo, input strani', async () => {
    fake.docgenMarkdown = '# Regolamento ricerca\n\n#### Art. 4 – Fondo\n\nIl fondo per le funzioni tecniche è ripartito tra RUP e DEC.\n\n#### Art. 5\n\nGli incentivi sono liquidati a consuntivo.\n';
    const v = await upload(admin);
    await publish(v.body.id, '2025-05-01');
    await idle();
    const cerca = (q: string, extra = '') => api<NormaSearchResult>(`/norme/cerca?q=${encodeURIComponent(q)}${extra}`, operator);

    const words = await cerca('ripartizione del fondo');
    expect(words.status).toBe(200);
    expect(words.body.hits.find((h) => h.documentId === v.body.documentId)).toMatchObject({ documentId: v.body.documentId, article: '4', heading: 'Art. 4 – Fondo', kind: 'regolamento', validFrom: '2025-05-01' });

    // Nessuna parola in comune: lo trova solo il vettore (finto) di «compensi tecnici» = «incentivi».
    const meaning = await cerca('compensi tecnici');
    expect(meaning.body.hits.some((h) => h.documentId === v.body.documentId && h.article === '5')).toBe(true);

    expect((await cerca('ripartizione del fondo', '&data=2025-04-01')).body.hits.some((h) => h.documentId === v.body.documentId)).toBe(false);
    expect((await cerca('ripartizione del fondo', '&kind=legge')).body.hits.some((h) => h.documentId === v.body.documentId)).toBe(false);
    expect((await cerca('fondo', '&limit=1')).body.hits).toHaveLength(1);

    const odd = await cerca('"il" & : " ) (');
    expect(odd.status).toBe(200);
    expect((await cerca('x')).status).toBe(400);
    fake.docgenMarkdown = '# Regolamento incentivi\n\n#### Art. 1 – Oggetto\n\nIl fondo incentivi è ripartito.\n\n#### Art. 2\n\nAltro.\n';
  });

  it('ricerca senza embedding (endpoint giù): solo parole, nessun errore', async () => {
    fake.embedDown = true;
    const r = await api<NormaSearchResult>(`/norme/cerca?q=${encodeURIComponent('funzioni tecniche')}`, operator);
    expect(r.status).toBe(200);
    expect(r.body.hits.some((h) => h.article === '4')).toBe(true);
  });

  it('chunk di un altro modello (dimensione diversa) esclusi dal coseno, senza errori', async () => {
    const { DataSource } = await import('typeorm');
    const ds = app.get(DataSource);
    await ds.query(`UPDATE document_chunks SET embedding = '[1,0]'::vector, embedding_model = 'vecchio' WHERE ordinal = 0`);
    const r = await api<NormaSearchResult>(`/norme/cerca?q=${encodeURIComponent('compensi tecnici')}`, operator);
    expect(r.status).toBe(200);
    // L'art. 5 si trova solo col vettore: un errore di dimensione farebbe ripiegare sul full-text.
    expect(r.body.hits.some((h) => h.article === '5' && h.text.includes('consuntivo'))).toBe(true);
    expect((await post<{ chunks: number }>('/norme/embedding/ricalcola', admin)).body.chunks).toBeGreaterThan(0);
    await idle();
    const [{ n }] = (await ds.query(`SELECT count(*)::int AS n FROM document_chunks WHERE embedding_model IS DISTINCT FROM 'emb'`)) as { n: number }[];
    expect(n).toBe(0);
  });

  it('endpoint embedding lento: la ricerca ripiega sulle parole senza aspettare', async () => {
    fake.queryEmbedDelayMs = 5000;
    const start = Date.now();
    const r = await api<NormaSearchResult>(`/norme/cerca?q=${encodeURIComponent('funzioni tecniche')}`, operator);
    expect(r.status).toBe(200);
    expect(Date.now() - start).toBeLessThan(2000);
    expect(r.body.hits.some((h) => h.article === '4')).toBe(true);
  });

  it('testo grande: pubblicato a lotti, chunk entro il limite, tutti con embedding', async () => {
    const commi = Array.from({ length: 1200 }, (_, i) => `${i + 1}. ${'Disposizione del testo unico molto lungo. '.repeat(20).trim()}`);
    fake.docgenMarkdown = `# Testo unico\n\n#### Art. 1\n\n${commi.join('\n\n')}\n`;
    const v = await upload(admin);
    const pub = await publish(v.body.id, '2025-02-01');
    expect(pub.status).toBe(201);
    expect(pub.body.chunks).toBeGreaterThan(500);
    await idle();
    const d = await api<NormaDetail>(`/norme/${v.body.documentId}`, operator);
    expect(d.body).toMatchObject({ chunks: pub.body.chunks, embedded: pub.body.chunks });
    const { DataSource } = await import('typeorm');
    const [{ max }] = (await app.get(DataSource).query(`SELECT max(length(text))::int AS max FROM document_chunks WHERE version_id = $1`, [v.body.id])) as { max: number }[];
    expect(max).toBeLessThanOrEqual(2000);
    fake.docgenMarkdown = '# Regolamento incentivi\n\n#### Art. 1 – Oggetto\n\nIl fondo incentivi è ripartito.\n\n#### Art. 2\n\nAltro.\n';
  }, 60000);

  it('ricalcolo: una versione che il modello rifiuta non blocca le altre', async () => {
    fake.embedDown = true;
    const docs: string[] = [];
    for (const text of ['Testo RIFIUTATO dal modello.', 'Primo accettato.', 'Secondo accettato.', 'Terzo accettato.', 'Quarto accettato.']) {
      fake.docgenMarkdown = `# Ricalcolo\n\n#### Art. 1\n\n${text}\n`;
      const v = await upload(admin);
      await publish(v.body.id, '2025-02-01');
      docs.push(v.body.documentId);
    }
    await idle();
    fake.embedDown = false;
    fake.rejectText = 'RIFIUTATO';
    await post('/norme/embedding/ricalcola', admin);
    await idle();
    const embedded = await Promise.all(docs.map(async (id) => (await api<NormaDetail>(`/norme/${id}`, operator)).body.embedded));
    expect(embedded).toEqual([0, 1, 1, 1, 1]);
    fake.docgenMarkdown = '# Regolamento incentivi\n\n#### Art. 1 – Oggetto\n\nIl fondo incentivi è ripartito.\n\n#### Art. 2\n\nAltro.\n';
  });

  it('bozza modificata mentre si pubblica: chunk sempre uguali al testo pubblicato', async () => {
    const { DataSource } = await import('typeorm');
    const ds = app.get(DataSource);
    for (let i = 0; i < 15; i++) {
      const v = await upload(admin);
      await api(`/norme/versioni/${v.body.id}`, admin, { method: 'PUT', body: JSON.stringify({ validFrom: '2025-02-01' }) });
      await Promise.all([
        post(`/norme/versioni/${v.body.id}/pubblica`, admin),
        api(`/norme/versioni/${v.body.id}`, admin, { method: 'PUT', body: JSON.stringify({ markdown: `# Nuovo\n\n#### Art. 9\n\nTesto NUOVO ${i}.\n` }) }),
      ]);
      const [row] = (await ds.query(
        `SELECT v.status, v.markdown, coalesce(string_agg(c.text, '|'), '') AS chunks FROM document_versions v
         LEFT JOIN document_chunks c ON c.version_id = v.id WHERE v.id = $1 GROUP BY v.id`,
        [v.body.id],
      )) as { status: string; markdown: string; chunks: string }[];
      if (row!.status === 'published') {
        for (const t of row!.chunks.split('|')) expect(row!.markdown, `giro ${i}`).toContain(t);
      }
    }
  }, 60000);

  it('legge archiviata: aggiunta di nuovo, torna visibile', async () => {
    const a = (await api<NormaSummary[]>('/norme?kind=legge', admin)).body.find((n) => n.title === 'Legge di prova A')!;
    expect((await post(`/norme/${a.id}/archivia`, admin)).status).toBe(204);
    const again = await post<NormaDetail>('/norme/normattiva', admin, { ref: URN_A });
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(a.id);
    expect((await api<NormaSummary[]>('/norme?kind=legge', operator)).body.some((n) => n.id === a.id)).toBe(true);
    expect((await post('/norme/normattiva', admin, { ref: URN_A })).status).toBe(409);
  });

  it('legge archiviata aggiunta di nuovo con una data passata: resta il testo di oggi', async () => {
    const urn = 'urn:nir:stato:legge:2010-10-10;10';
    fake.laws.set(urn, law(urn, 'Archivio', '20261007', 'Testo vigente oggi.'));
    const c = (await post<NormaDetail>('/norme/normattiva', admin, { ref: urn })).body;
    expect((await post(`/norme/${c.id}/archivia`, admin)).status).toBe(204);

    const past = `https://www.normattiva.it/uri-res/N2Ls?${urn}!vig=2020-01-01`;
    fake.laws.set(past, law(urn, 'Archivio', '20190601', 'Testo del 2019.'));
    const again = await post<NormaDetail>('/norme/normattiva', admin, { ref: past });
    expect(again.status).toBe(201);
    expect(again.body.markdown).toContain('Testo vigente oggi.');
  });

  it('articolo vigente per estremi o titolo; spezzato in più passaggi; ambiguo o assente', async () => {
    const a4 = await svc.article('Regolamento ricerca', 'art. 4');
    expect(a4).toMatchObject({ title: 'Regolamento ricerca', article: '4', heading: 'Art. 4 – Fondo', validFrom: '2025-05-01', kind: 'regolamento' });
    expect(a4.text).toContain('funzioni tecniche');
    expect((await svc.article(a4.documentId, '5')).text).toContain('consuntivo');

    const long = await svc.article('Testo unico', '1');
    expect(long.text.startsWith('1. Disposizione')).toBe(true);
    expect(long.text).toContain('\n\n1200. Disposizione');

    await expect(svc.article('Regolamento ricerca', '4', '2025-04-01')).rejects.toThrow(/vigente dal 2025-05-01/);
    await expect(svc.article('Regolamento ricerca', '99')).rejects.toThrow(/art\. 99/i);
    await expect(svc.article('Regolamento incentivi', '1')).rejects.toThrow(/più documenti/i);
    await expect(svc.article('tributi locali', '1')).rejects.toThrow(/nessun documento/i);
    await expect(svc.article('Regolamento incentivi', '1')).rejects.toThrow(/\(id [0-9a-f-]{36}\)/);
    await expect(svc.article('tributi locali', '1')).rejects.toThrow(/Documenti vigenti: Legge di prova A .* \(id [0-9a-f-]{36}\)/);
  });

  it('numerazione che riparte: primo articolo, nota con gli altri', async () => {
    fake.docgenMarkdown = '# Disciplinare servizi\n\n## Parte I\n\n#### Art. 1 – Oggetto\n\nPrima parte.\n\n#### Art. 2\n\nAltro.\n\n## Parte II\n\n#### Art. 1 – Oggetto della seconda parte\n\nSeconda parte.\n';
    const v = await upload(admin);
    await publish(v.body.id, '2025-06-01');
    const a1 = await svc.article('Disciplinare servizi', '1');
    expect(a1.text).toBe('Prima parte.');
    expect(a1.note).toMatch(/Parte II/);
    expect((await svc.article('Disciplinare servizi', '2')).note).toBeUndefined();
  });

  it('ricerca: come è stato trovato ogni passaggio', async () => {
    const { hits: words } = await svc.search('funzioni tecniche', {});
    expect(words.find((h) => h.article === '4' && h.title === 'Regolamento ricerca')?.matchedBy).toContain('parole');
    // Nessun passaggio contiene «compensi» e «tecnici»: per vicinanza o, col ripiego, con una parte delle parole.
    const { hits: meaning } = await svc.search('compensi tecnici', {});
    expect(meaning.length).toBeGreaterThan(0);
    for (const h of meaning) expect(h.matchedBy).not.toContain('parole');
    expect(meaning.find((h) => h.article === '4' && h.title === 'Regolamento ricerca')?.matchedBy).toContain('alcune parole');
    // Nessuna parola presente: solo per vicinanza.
    const { hits: none } = await svc.search('emolumenti accessori', {});
    for (const h of none) expect(h.matchedBy).toEqual(['significato']);
  });

  it('ricerca: domanda lunga senza passaggi con tutte le parole → quelli con una parte', async () => {
    const { hits } = await svc.search('incentivi funzioni tecniche pagamento bonifico tesoreria piattaforma', { limit: 50 });
    const some = hits.filter((h) => h.title === 'Regolamento ricerca' && h.matchedBy.includes('alcune parole')).map((h) => h.article);
    expect(some).toEqual(expect.arrayContaining(['4', '5']));
  });

  describe('ricerca: perimetro e limiti', () => {
    const URN_S = 'urn:nir:stato:legge:2000-04-04;4';
    const URN_T = 'urn:nir:stato:legge:2000-05-05;5';
    let idS = '';
    let idT = '';

    beforeAll(async () => {
      fake.laws.set(URN_S, {
        ...law(URN_S, 'S', '20260101'),
        markdown:
          '# Legge di prova S\n\n#### Art. 1 – Garanzie\n\n1. La fideiussione quinquennale è richiesta.\n\n' +
          '#### Art. 2\n\n((ARTICOLO ABROGATO DALLA L. 1 GENNAIO 2020, N. 1))\n\n' +
          '#### Art. 3 – Norme transitorie\n\n1. La fideiussione quinquennale resta per le gare in corso.\n\n' +
          '## Allegato II.14 – Esecuzione\n\n#### Art. 2\n\n1. Il direttore verifica la fideiussione quinquennale.\n',
      });
      fake.laws.set(URN_T, {
        ...law(URN_T, 'T', '20260101'),
        markdown:
          '# Legge di prova T\n\n' +
          [1, 2, 3, 4].map((n) => `#### Art. ${n}\n\n${n}. Fideiussione quinquennale, caso ${n}.`).join('\n\n') +
          '\n',
      });
      idS = (await post<NormaDetail>('/norme/normattiva', admin, { ref: URN_S })).body.id;
      idT = (await post<NormaDetail>('/norme/normattiva', admin, { ref: URN_T })).body.id;
      await idle();
    });

    it('predefinito: solo corpo, esclusi contati', async () => {
      const r = await svc.search('fideiussione quinquennale', { documents: [idS] });
      expect(r.hits.map((h) => [h.article, h.scope])).toEqual([['1', 'corpo']]);
      expect(r.excluded).toEqual({ allegato: 1, transitorie: 1 });
    });

    it('allegati chiesti o nominati nella domanda; abrogati mai', async () => {
      const r = await svc.search('fideiussione quinquennale', { documents: [idS], scopes: ['corpo', 'allegato'] });
      expect(r.hits.find((h) => h.scope === 'allegato')).toMatchObject({ annex: 'II.14', article: '2' });
      expect(r.excluded).toEqual({ allegato: 0, transitorie: 1 });
      const named = await svc.search('allegato II.14 fideiussione quinquennale', { documents: [idS] });
      expect(named.hits.some((h) => h.scope === 'allegato')).toBe(true);
      const transitorie = await svc.search('disposizioni transitorie fideiussione', { documents: [idS] });
      expect(transitorie.hits.some((h) => h.scope === 'transitorie')).toBe(true);
      const repealed = await svc.search('articolo abrogato', { documents: [idS], scopes: ['corpo', 'abrogato'] });
      expect(repealed.hits.some((h) => h.scope === 'abrogato')).toBe(false);
    });

    it('massimo per legge, «trovato anche in», limite ai documenti scelti', async () => {
      const r = await svc.search('fideiussione quinquennale', { documents: [idS, idT], perDocument: 2, limit: 5 });
      expect(r.hits.filter((h) => h.documentId === idT)).toHaveLength(2);
      expect(r.alsoIn).toContainEqual(expect.objectContaining({ documentId: idT, count: 2, title: 'Legge di prova T' }));
      const onlyT = await svc.search('fideiussione quinquennale', { documents: [idT] });
      expect(new Set(onlyT.hits.map((h) => h.documentId))).toEqual(new Set([idT]));
    });

    it('passaggi solo per significato limitati', async () => {
      const r = await svc.search('compensi tecnici', { meaningOnly: 1 });
      // Il tetto vale per i passaggi senza nessuna delle parole; quelli con una parte («alcune parole») no.
      expect(r.hits.filter((h) => h.matchedBy.length === 1 && h.matchedBy[0] === 'significato').length).toBeLessThanOrEqual(1);
    });
  });

  describe('articoli degli allegati, indice, elenco', () => {
    const URN_U = 'urn:nir:stato:legge:2000-06-06;6';
    let idU = '';

    beforeAll(async () => {
      fake.laws.set(URN_U, {
        ...law(URN_U, 'U', '20260101'),
        markdown:
          '# Legge di prova U\n\n## Parte I – Principi\n\n#### Art. 1 – Oggetto\n\nCorpo uno.\n\n' +
          '## Allegato II.14 – Esecuzione\n\n#### Art. 1\n\nAllegato uno.\n\n#### Art. 7\n\nAllegato sette.\n',
      });
      idU = (await post<NormaDetail>('/norme/normattiva', admin, { ref: URN_U })).body.id;
      await idle();
    });

    it('articolo del corpo o dell\'allegato indicato', async () => {
      expect((await svc.article(idU, '1')).text).toBe('Corpo uno.');
      expect(await svc.article(idU, '1', undefined, 'II.14')).toMatchObject({ text: 'Allegato uno.', annex: 'II.14' });
      expect((await svc.article(idU, '1')).annex).toBeNull();
    });

    it('articolo solo in un allegato chiesto senza allegato: errore che indica l\'allegato', async () => {
      await expect(svc.article(idU, '7')).rejects.toThrow(/II\.14/);
      await expect(svc.article(idU, '9', undefined, 'II.14')).rejects.toThrow(/allegato II\.14/);
    });

    it('allegato scritto in modo diverso: riconosciuto; inesistente: errore con gli allegati disponibili', async () => {
      expect(await svc.article(idU, '1', undefined, 'Allegato ii.14')).toMatchObject({ text: 'Allegato uno.', annex: 'II.14' });
      expect(await svc.article(idU, '7', undefined, 'all. II. 14')).toMatchObject({ text: 'Allegato sette.', annex: 'II.14' });
      await expect(svc.article(idU, '1', undefined, 'II.99')).rejects.toThrow(/allegato II\.99 non presente.*disponibili: II\.14/i);
    });

    it('indice dal Markdown della versione vigente', async () => {
      const { doc, nodes } = await svc.outlineOf(idU);
      expect(doc.id).toBe(idU);
      expect(nodes.map((n) => n.title)).toEqual(['Parte I – Principi', 'Allegato II.14 – Esecuzione']);
    });

    it('elenco dei documenti vigenti a pagine, filtro per testo', async () => {
      const all = await svc.listDocuments({ pagina: 1 });
      expect(all.rows.length).toBe(Math.min(25, all.total));
      expect(all.total).toBeGreaterThan(0);
      const u = await svc.listDocuments({ testo: 'prova U', pagina: 1 });
      expect(u).toEqual({ rows: [{ id: idU, reference: expect.any(String), title: 'Legge di prova U', kind: 'legge' }], total: 1 });
      expect((await svc.listDocuments({ testo: 'prova U', pagina: 2 })).rows).toEqual([]);
    });
  });

  it('riclassificazione all\'avvio: scope e allegati sui passaggi esistenti, embedding conservati', async () => {
    const { DataSource } = await import('typeorm');
    const urn = 'urn:nir:stato:legge:2000-03-03;3';
    fake.laws.set(urn, {
      ...law(urn, 'R', '20260101'),
      markdown:
        '# Legge di prova R\n\n#### Art. 1 – Oggetto\n\nTesto del corpo.\n\n#### Art. 2\n\n((ARTICOLO ABROGATO DALLA L. 1 GENNAIO 2020, N. 1))\n\n' +
        '#### Art. 3 – Norme transitorie\n\nTransitoria.\n\n## Allegato II.14 – Esecuzione\n\n#### Art. 1\n\nTesto dell\'allegato.\n',
    });
    const r = await post<NormaDetail>('/norme/normattiva', admin, { ref: urn });
    expect(r.status).toBe(201);
    await idle();
    const ds = app.get(DataSource);
    // Passaggi come prima della PR: tutti corpo, senza allegato; chunker mai eseguito.
    await ds.query(
      `UPDATE document_chunks c SET scope = 'corpo', annex = NULL, heading = 'vecchio' FROM document_versions v WHERE v.id = c.version_id AND v.document_id = $1`,
      [r.body.id],
    );
    await ds.query(`DELETE FROM app_settings WHERE key = 'norme.chunker'`);
    const res = await svc.reclassify();
    expect(res.versions).toBeGreaterThan(0);
    const rows = (await ds.query(
      `SELECT c.article, c.scope, c.annex, c.heading, c.embedding IS NOT NULL AS emb FROM document_chunks c
       JOIN document_versions v ON v.id = c.version_id WHERE v.document_id = $1 ORDER BY c.ordinal`,
      [r.body.id],
    )) as { article: string; scope: string; annex: string | null; heading: string; emb: boolean }[];
    expect(rows.map((x) => [x.article, x.scope, x.annex])).toEqual([
      ['1', 'corpo', null],
      ['2', 'abrogato', null],
      ['3', 'transitorie', null],
      ['1', 'allegato', 'II.14'],
    ]);
    expect(rows[3]!.heading).toBe('Allegato II.14 – Esecuzione › Art. 1');
    expect(rows.every((x) => x.emb)).toBe(true);
    const [setting] = (await ds.query(`SELECT value FROM app_settings WHERE key = 'norme.chunker'`)) as { value: number }[];
    expect(setting!.value).toBe(CHUNKER_VERSION);
    expect((await svc.reclassify()).versions).toBe(0);
  });

  it('aggiornamento nello stesso giorno: embedding dei passaggi invariati conservati, nuovi solo per i testi cambiati', async () => {
    const { DataSource } = await import('typeorm');
    const urn = 'urn:nir:stato:legge:2000-08-08;8';
    fake.laws.set(urn, law(urn, 'E', '20260101'));
    const r = await post<NormaDetail>('/norme/normattiva', admin, { ref: urn });
    await idle();
    const ds = app.get(DataSource);
    // Vettore riconoscibile: se resta, il passaggio non è stato ricalcolato.
    await ds.query(
      `UPDATE document_chunks c SET embedding = '[9,9,9,9]'::vector FROM document_versions v WHERE v.id = c.version_id AND v.document_id = $1`,
      [r.body.id],
    );
    fake.laws.set(urn, law(urn, 'E', '20260101', 'Testo cambiato in un solo articolo.'));
    expect((await svc.syncNormattiva({ tutte: true })).updated).toBeGreaterThan(0);
    await idle();
    const rows = (await ds.query(
      `SELECT c.article, c.embedding::text AS e FROM document_chunks c JOIN document_versions v ON v.id = c.version_id
       WHERE v.document_id = $1 ORDER BY c.ordinal`,
      [r.body.id],
    )) as { article: string; e: string | null }[];
    expect(rows.map((x) => x.article)).toEqual(['1', '2']);
    expect(rows[0]!.e).not.toBeNull();
    expect(rows[0]!.e).not.toBe('[9,9,9,9]');
    expect(rows[1]!.e).toBe('[9,9,9,9]');
  });

  it('riclassificazioni contemporanee (avvio di due repliche): passaggi mai duplicati', async () => {
    const { DataSource } = await import('typeorm');
    const urn = 'urn:nir:stato:legge:2000-09-09;9';
    fake.laws.set(urn, law(urn, 'F', '20260101'));
    const r = await post<NormaDetail>('/norme/normattiva', admin, { ref: urn });
    await idle();
    const ds = app.get(DataSource);
    // Testi diversi dal Markdown: la riclassificazione deve rifare i passaggi.
    await ds.query(
      `UPDATE document_chunks c SET text = 'vecchio ' || c.text FROM document_versions v WHERE v.id = c.version_id AND v.document_id = $1`,
      [r.body.id],
    );
    await ds.query(`DELETE FROM app_settings WHERE key = 'norme.chunker'`);
    await Promise.all([svc.reclassify(), svc.reclassify()]);
    const [{ n }] = (await ds.query(
      `SELECT count(*)::int AS n FROM document_chunks c JOIN document_versions v ON v.id = c.version_id WHERE v.document_id = $1`,
      [r.body.id],
    )) as [{ n: number }];
    expect(n).toBe(2);
    await idle();
  });

  it('addNormattiva passa dalla coda: lavoro scarica/admin fatto, origine admin', async () => {
    const urn = 'urn:nir:stato:legge:2001-01-01;11';
    fake.laws.set(urn, law(urn, 'Q', '20260101'));
    const r = await post<NormaDetail>('/norme/normattiva', admin, { ref: urn });
    expect(r.status).toBe(201);
    const ds = app.get(DataSource);
    const jobs = (await ds.query(`SELECT azione, origine, stato FROM law_imports WHERE chiave = $1`, [urn])) as unknown[];
    expect(jobs).toEqual([{ azione: 'scarica', origine: 'admin', stato: 'fatto' }]);
    const [doc] = (await ds.query(`SELECT origine FROM documents WHERE normattiva_urn = $1`, [urn])) as { origine: string }[];
    expect(doc!.origine).toBe('admin');
    // Doppione: ancora 409, senza chiamare Normattiva di nuovo.
    expect((await post('/norme/normattiva', admin, { ref: urn })).status).toBe(409);
  });

  it("catalogo all'avvio: solo le voci mancanti del tipo di ente; due avvii → nessun duplicato", async () => {
    const ds = app.get(DataSource);
    const queue = app.get(LawQueueService);
    queue.stop();
    const voci = catalogFor('provincia');
    const [present, archived] = voci;
    const insertDoc = (urn: string, archivedAt: string | null) =>
      ds.query(
        `INSERT INTO documents (id, kind, title, reference, source, normattiva_urn, created_by, archived_at, origine)
         VALUES (gen_random_uuid(), 'legge', 'Voce di prova', '', 'normattiva', $1, 'test', $2, 'catalogo')`,
        [urn, archivedAt],
      );
    try {
      await insertDoc(present!.urn, null);
      await insertDoc(archived!.urn, new Date().toISOString());
      await ds.query(
        `INSERT INTO app_settings (key, value) VALUES ('ente', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify({ tipo: 'provincia', nome: 'Provincia di prova', atUrl: null, fineMandato: null })],
      );
      const [a, b] = await Promise.all([svc.enqueueCatalog(), svc.enqueueCatalog()]);
      const rows = (await ds.query(`SELECT chiave FROM law_imports WHERE origine = 'catalogo' AND azione = 'scarica'`)) as { chiave: string }[];
      expect(rows.length).toBe(voci.length - 2);
      expect(new Set(rows.map((r) => r.chiave)).size).toBe(rows.length);
      expect(rows.map((r) => r.chiave)).not.toContain(present!.urn);
      expect(rows.map((r) => r.chiave)).not.toContain(archived!.urn);
      expect(Math.max(a, b)).toBe(voci.length - 2);
    } finally {
      await ds.query(`DELETE FROM law_imports WHERE origine = 'catalogo'`);
      await ds.query(`DELETE FROM documents WHERE created_by = 'test'`);
      await ds.query(`DELETE FROM app_settings WHERE key = 'ente'`);
      queue.start();
    }
  });

  it('catalogo: stato per voce, scaricate dall\'assistente; riprova errori solo admin', async () => {
    const ds = app.get(DataSource);
    const queue = app.get(LawQueueService);
    queue.stop();
    const voci = catalogFor('provincia');
    const [present, repealed, failed, queued] = voci;
    try {
      await ds.query(
        `INSERT INTO app_settings (key, value) VALUES ('ente', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify({ tipo: 'provincia', nome: 'Provincia di prova', atUrl: null, fineMandato: null })],
      );
      const insertDoc = (urn: string | null, abrogata: string | null, origine: string, title = 'Voce di prova') =>
        ds.query(
          `INSERT INTO documents (id, kind, title, reference, source, normattiva_urn, created_by, abrogata_dal, origine)
           VALUES (gen_random_uuid(), 'legge', $4, 'L. 1/2000', 'normattiva', $1, 'test', $2, $3)`,
          [urn, abrogata, origine, title],
        );
      // Altri test lasciano lavori in errore: conteggi relativi.
      const before = await queue.summary();
      await insertDoc(present!.urn, null, 'catalogo');
      await insertDoc(repealed!.urn, '2026-01-01', 'catalogo');
      await insertDoc('urn:nir:stato:legge:1999-09-09;999', null, 'assistente', 'Legge chiesta dall\'assistente');
      await ds.query(
        `INSERT INTO law_imports (id, azione, chiave, richiesta, origine, priorita, stato, tentativi, ultimo_errore)
         VALUES (gen_random_uuid(), 'scarica', $1, $2, 'catalogo', 3, 'errore', 3, 'atto non trovato')`,
        [failed!.urn, JSON.stringify({ ref: failed!.urn })],
      );
      await queue.enqueue({ azione: 'scarica', chiave: queued!.urn, richiesta: { ref: queued!.urn }, origine: 'catalogo' });

      const r = await api<CatalogResponse>('/norme/catalogo', operator);
      expect(r.status).toBe(200);
      expect(r.body.enteTipo).toBe('provincia');
      expect(r.body.voci).toHaveLength(voci.length);
      const by = new Map(r.body.voci.map((v) => [v.key, v]));
      expect(by.get(present!.key)).toMatchObject({ stato: 'presente', documentId: expect.any(String) });
      expect(by.get(repealed!.key)!.stato).toBe('abrogata');
      expect(by.get(failed!.key)).toMatchObject({ stato: 'errore', errore: 'atto non trovato' });
      expect(by.get(queued!.key)!.stato).toBe('in_coda');
      expect(by.get(voci[4]!.key)!.stato).toBe('mancante');
      expect(r.body.scaricateDallAssistente.map((d) => d.titolo)).toEqual(["Legge chiesta dall'assistente"]);
      expect(r.body.coda).toMatchObject({ in_coda: before.in_coda + 1, errore: before.errore + 1 });

      expect((await post('/norme/catalogo/riprova', operator)).status).toBe(403);
      const retry = await post<{ rimessi: number }>('/norme/catalogo/riprova', admin);
      expect(retry.status).toBe(200);
      expect(retry.body.rimessi).toBeGreaterThanOrEqual(1);
      const after = await api<CatalogResponse>('/norme/catalogo', operator);
      expect(after.body.voci.find((v) => v.key === failed!.key)!.stato).toBe('in_coda');
    } finally {
      await ds.query(`DELETE FROM law_imports WHERE origine = 'catalogo'`);
      await ds.query(`DELETE FROM documents WHERE created_by = 'test'`);
      await ds.query(`DELETE FROM app_settings WHERE key = 'ente'`);
      queue.start();
    }
  });

  it('legge con abrogata_dal esclusa da ricerca, articolo ed elenco', async () => {
    const urn = 'urn:nir:stato:legge:2001-02-02;12';
    fake.laws.set(urn, law(urn, 'ZZ9', '20260101', 'Disposizione zanzibarica unica.'));
    const r = await post<NormaDetail>('/norme/normattiva', admin, { ref: urn });
    expect(r.status).toBe(201);
    await idle();
    const found = async () => (await api<NormaSearchResult>(`/norme/cerca?q=zanzibarica`, operator)).body.hits.filter((h) => h.documentId === r.body.id).length;
    expect(await found()).toBe(1);
    await app.get(DataSource).query(`UPDATE documents SET abrogata_dal = current_date WHERE id = $1`, [r.body.id]);
    expect(await found()).toBe(0);
    await expect(svc.article(r.body.id, '1')).rejects.toThrow();
    expect((await svc.listDocuments({ testo: 'Legge di prova ZZ9', pagina: 1 })).total).toBe(0);
  });

  describe('aggiornamento giornaliero e abrogazioni', () => {
    const CURSOR = 'norme.aggiornamento';
    const ds = () => app.get(DataSource);
    const setCursor = (day: string | null) =>
      day === null
        ? ds().query(`DELETE FROM app_settings WHERE key = $1`, [CURSOR])
        : ds().query(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [
            CURSOR,
            JSON.stringify({ ultimoControllo: day }),
          ]);
    const cursor = async () =>
      ((await ds().query(`SELECT value FROM app_settings WHERE key = $1`, [CURSOR])) as { value: { ultimoControllo: string } }[])[0]?.value
        .ultimoControllo ?? null;
    const shift = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
    const today = () => todayRome();
    const addLaw = async (urn: string, n: string, codiceRedaz: string) => {
      fake.laws.set(urn, { ...law(urn, n, '20260101'), codiceRedaz });
      expect((await post<NormaDetail>('/norme/normattiva', admin, { ref: urn })).status).toBe(201);
    };

    beforeEach(() => {
      fake.updated = [];
      fake.updatedCalls = [];
      fake.resolve.clear();
      fake.fetched = [];
    });

    it('primo giro senza cursore: cursore a oggi, nessuna chiamata', async () => {
      await setCursor(null);
      const r = await svc.syncNormattiva();
      expect(r).toEqual({ checked: 0, updated: 0, errors: [] });
      expect(fake.updatedCalls).toEqual([]);
      expect(fake.fetched).toEqual([]);
      expect(await cursor()).toBe(today());
    });

    it("solo le leggi nell'elenco degli aggiornati si riscaricano; sovrapposizione di 2 giorni", async () => {
      const X = 'urn:nir:stato:legge:2002-03-03;21';
      const Y = 'urn:nir:stato:legge:2002-03-04;22';
      await addLaw(X, 'UX', 'UPDX0001');
      await addLaw(Y, 'UY', 'UPDY0001');
      fake.laws.set(X, { ...law(X, 'UX', '20260101', 'Testo cambiato.'), codiceRedaz: 'UPDX0001' });
      fake.fetched = [];
      const start = shift(today(), -5);
      await setCursor(start);
      fake.updated = [{ urn: null, codiceRedaz: 'UPDX0001', dataUltimaModifica: today() }];
      const r = await svc.syncNormattiva();
      expect(fake.updatedCalls).toEqual([{ dal: shift(start, -2), al: today() }]);
      expect(fake.fetched).toEqual([X]);
      expect(r).toMatchObject({ checked: 1, updated: 1, errors: [] });
      expect(await cursor()).toBe(today());
    });

    it('errore di un lavoro → cursore fermo', async () => {
      const X = 'urn:nir:stato:legge:2002-03-05;23';
      await addLaw(X, 'UZ', 'UPDZ0001');
      const start = shift(today(), -3);
      await setCursor(start);
      fake.updated = [{ urn: X, codiceRedaz: 'ALTRO', dataUltimaModifica: today() }];
      fake.gatewayDown.add(X);
      const r = await svc.syncNormattiva();
      expect(r.errors).toHaveLength(1);
      expect(await cursor()).toBe(start);
    });

    it('solo errori permanenti (atto sparito, 404): cursore avanzato, errore segnalato', async () => {
      const X = 'urn:nir:stato:legge:2002-03-08;26';
      await addLaw(X, 'UP', 'UPDP0001');
      fake.laws.delete(X);
      await setCursor(shift(today(), -3));
      fake.updated = [{ urn: X, codiceRedaz: 'UPDP0001', dataUltimaModifica: today() }];
      const r = await svc.syncNormattiva();
      expect(r.errors).toHaveLength(1);
      expect(await cursor()).toBe(today());
    });

    it("«Aggiorna ora» dell'admin: 202 subito, controllo di tutte le leggi in coda", async () => {
      const n = (await ds().query(
        `SELECT count(*)::int AS n FROM documents WHERE source = 'normattiva' AND normattiva_urn IS NOT NULL AND archived_at IS NULL AND abrogata_dal IS NULL`,
      )) as { n: number }[];
      expect((await post('/norme/normattiva/aggiorna', operator)).status).toBe(403);
      const r = await post<NormaSyncStarted>('/norme/normattiva/aggiorna', admin);
      expect(r.status).toBe(202);
      expect(r.body).toEqual({ leggi: n[0]!.n });
      await svc.lastFullSync;
    });

    it('elenco degli aggiornati non riuscito → cursore fermo, nessun download', async () => {
      const start = shift(today(), -3);
      await setCursor(start);
      // Gateway giù solo per l'elenco degli aggiornati.
      const svcAny = svc as unknown as { normattiva: { updated: () => Promise<never> } };
      const orig = svcAny.normattiva.updated;
      svcAny.normattiva.updated = () => Promise.reject(new Error('normattiva-gateway non raggiungibile'));
      try {
        const r = await svc.syncNormattiva();
        expect(r.errors).toHaveLength(1);
        expect(fake.fetched).toEqual([]);
        expect(await cursor()).toBe(start);
      } finally {
        svcAny.normattiva.updated = orig;
      }
    });

    it('gap > 12 mesi → riscarico completo senza elenco', async () => {
      await setCursor(shift(today(), -400));
      const laws = (await ds().query(
        `SELECT normattiva_urn FROM documents WHERE source = 'normattiva' AND archived_at IS NULL AND abrogata_dal IS NULL`,
      )) as { normattiva_urn: string }[];
      await svc.syncNormattiva();
      expect(fake.updatedCalls).toEqual([]);
      expect(new Set(fake.fetched)).toEqual(new Set(laws.map((l) => l.normattiva_urn)));
    });

    it('abrogazione: abrogata_dal impostata, legge fuori dalla ricerca; nessun candidato → invariata', async () => {
      const Z = 'urn:nir:stato:legge:2002-03-06;24';
      const W = 'urn:nir:stato:legge:2002-03-07;25';
      await addLaw(Z, 'AZ', 'ABRZ0001');
      await addLaw(W, 'AW', 'ABRW0001');
      fake.resolve.set(Z, [{ urn: Z, estremi: 'LEGGE 6 marzo 2002, n. 24', titolo: 'Prova', codiceRedaz: 'ABRZ0001', dataGU: '2002-03-07', vigente: false }]);
      const r = await svc.checkRepeals();
      expect(r.abrogate).toBe(1);
      const rows = (await ds().query(`SELECT normattiva_urn, abrogata_dal::text AS a FROM documents WHERE normattiva_urn = ANY($1)`, [[Z, W]])) as {
        normattiva_urn: string;
        a: string | null;
      }[];
      expect(Object.fromEntries(rows.map((x) => [x.normattiva_urn, x.a]))).toEqual({ [Z]: today(), [W]: null });
      expect((await svc.listDocuments({ testo: 'Legge di prova AZ', pagina: 1 })).total).toBe(0);
      // Torna vigente (correzione su Normattiva): di nuovo visibile.
      fake.resolve.set(Z, [{ ...fake.resolve.get(Z)![0]!, vigente: true }]);
      await svc.checkRepeals();
      expect((await svc.listDocuments({ testo: 'Legge di prova AZ', pagina: 1 })).total).toBe(1);
    });
  });

  it('archiviazione', async () => {
    const v = await upload(admin);
    await publish(v.body.id, '2025-01-01');
    expect((await post(`/norme/${v.body.documentId}/archivia`, operator)).status).toBe(403);
    expect((await post(`/norme/${v.body.documentId}/archivia`, admin)).status).toBe(204);
    expect((await api<NormaSummary[]>('/norme', admin)).body.some((n) => n.id === v.body.documentId)).toBe(false);
    expect((await api(`/norme/${v.body.documentId}`, operator)).status).toBe(404);
  });
});
