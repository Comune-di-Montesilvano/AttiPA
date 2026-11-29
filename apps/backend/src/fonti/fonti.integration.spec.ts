import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AuthResponse, CatalogoItem, EnteResponse, OrgUnitInfo } from '@attipa/shared-types';
import { createTempDatabase, migrateTestDatabase } from '../../vitest.global-setup.js';

/** Modulo fonti su Postgres temporaneo: ente, dati storicizzati, strutture, catalogo. */
describe.skipIf(!process.env.DATABASE_URL)('fonti dell\'ente', () => {
  let db: Awaited<ReturnType<typeof createTempDatabase>>;
  let app: INestApplication;
  let base: string;
  let admin: string;
  let operator: string;

  const api = async <T = unknown>(path: string, token: string, init: RequestInit = {}) => {
    const res = await fetch(`${base}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers } });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  const send = <T = unknown>(method: string, path: string, token: string, payload?: unknown) =>
    api<T>(path, token, { method, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });

  beforeAll(async () => {
    db = await createTempDatabase(process.env.DATABASE_URL!, 'fonti');
    await migrateTestDatabase(db.url);
    vi.stubEnv('DATABASE_URL', db.url);
    vi.stubEnv('LDAP_HOST', 'mock');
    vi.stubEnv('JWT_SECRET', 'x'.repeat(64));
    vi.stubEnv('TINN_GATEWAY_URL', 'http://127.0.0.1:9');
    const { AppModule } = await import('../app.module.js');
    const { setupApp } = await import('../setup-app.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    setupApp(app as NestExpressApplication);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    const login = async (u: string) =>
      ((await (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: u }) })).json()) as AuthResponse)
        .access_token;
    admin = await login('admin');
    operator = await login('operator');
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await db?.drop();
    vi.unstubAllEnvs();
  }, 60000);

  it('ente: non configurato, poi impostato dall\'admin; operatore in sola lettura; tipo non valido 400', async () => {
    expect((await api<EnteResponse>('/fonti/ente', operator)).body).toEqual({ configurato: false, ente: null, dati: [] });
    const ente = { tipo: 'comune', nome: 'Comune di Prova', atUrl: 'https://prova.example/trasparenza', fineMandato: null };
    expect((await send('PUT', '/fonti/ente', operator, ente)).status).toBe(403);
    expect((await send('PUT', '/fonti/ente', admin, { ...ente, tipo: 'regione' })).status).toBe(400);
    expect((await send('PUT', '/fonti/ente', admin, { ...ente, nome: ' ' })).status).toBe(400);
    expect((await send('PUT', '/fonti/ente', admin, ente)).status).toBe(200);
    expect((await api<EnteResponse>('/fonti/ente', operator)).body).toMatchObject({ configurato: true, ente });
  });

  it('dati storicizzati: il catalogo usa quelli vigenti alla data', async () => {
    expect((await send('POST', '/fonti/ente/dati', admin, { asOf: '2024-12-31', population: 4800, employees: 30, source: 'ISTAT' })).status).toBe(201);
    expect((await send('POST', '/fonti/ente/dati', admin, { asOf: '2025-12-31', population: 5100, employees: 52, source: 'ISTAT' })).status).toBe(201);
    expect((await send('POST', '/fonti/ente/dati', admin, { asOf: '2025-12-31', population: 1 })).status).toBe(409);
    expect((await send('POST', '/fonti/ente/dati', admin, { asOf: '2025-02-30', population: 1 })).status).toBe(400);
    expect((await send('POST', '/fonti/ente/dati', admin, { asOf: '2026-12-31', population: -5 })).status).toBe(400);

    const peg = async (d: string) => (await api<CatalogoItem[]>(`/fonti/catalogo?data=${d}`, operator)).body.find((e) => e.key === 'peg')!;
    expect((await peg('2025-06-01')).livello).toBe('facoltativo');
    expect((await peg('2026-01-10')).livello).toBe('obbligatorio');
    const piao = (await api<CatalogoItem[]>('/fonti/catalogo?data=2025-06-01', operator)).body.find((e) => e.key === 'piao')!;
    expect(piao.varianteApplicata).toMatch(/semplificato/);
    const piao26 = (await api<CatalogoItem[]>('/fonti/catalogo?data=2026-01-10', operator)).body.find((e) => e.key === 'piao')!;
    expect(piao26.varianteApplicata).toBeUndefined();
    expect((await api('/fonti/catalogo?data=ieri', operator)).status).toBe(400);

    const dati = (await api<EnteResponse>('/fonti/ente', operator)).body.dati;
    expect(dati.map((d) => d.asOf)).toEqual(['2025-12-31', '2024-12-31']);
    expect((await send('DELETE', `/fonti/ente/dati/${dati[1]!.id}`, admin)).status).toBe(204);
  });

  it('strutture: validità, modifica, cancellazione', async () => {
    const s = await send<OrgUnitInfo>('POST', '/fonti/strutture', admin, { code: '01', name: 'Servizi generali', validFrom: '2024-01-01' });
    expect(s.status).toBe(201);
    expect((await send('POST', '/fonti/strutture', admin, { code: '02', name: 'X', validFrom: '2024-01-01', validTo: '2023-12-31' })).status).toBe(400);
    expect((await send('POST', '/fonti/strutture', operator, { code: '02', name: 'X', validFrom: '2024-01-01' })).status).toBe(403);
    const put = await send<OrgUnitInfo>('PUT', `/fonti/strutture/${s.body.id}`, admin, { code: '01', name: 'Servizi generali e risorse umane', validFrom: '2024-01-01', validTo: '2026-12-31' });
    expect(put.body).toMatchObject({ name: 'Servizi generali e risorse umane', validTo: '2026-12-31' });
    expect((await api<OrgUnitInfo[]>('/fonti/strutture', operator)).body.map((u) => u.code)).toEqual(['01']);
    expect((await send('DELETE', `/fonti/strutture/${s.body.id}`, admin)).status).toBe(204);
    expect((await send('DELETE', `/fonti/strutture/${s.body.id}`, admin)).status).toBe(404);
  });
});
