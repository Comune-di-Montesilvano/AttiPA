import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import type { AuthResponse, CatalogoItem, ChecklistResponse, VigentiResponse, EnteResponse, Fonte, FonteVersione, Incarico, NormaDraft, NotaCapitolo, OrgUnitInfo } from '@attipa/shared-types';
import { createTempDatabase, migrateTestDatabase } from '../../vitest.global-setup.js';
import { Appointment } from '../entities/appointment.entity.js';
import { ChapterNotesService } from './chapter-notes.service.js';

/** Modulo fonti su Postgres temporaneo: ente, dati storicizzati, strutture, catalogo. */
describe.skipIf(!process.env.DATABASE_URL)('fonti dell\'ente', () => {
  let db: Awaited<ReturnType<typeof createTempDatabase>>;
  let app: INestApplication;
  let base: string;
  let admin: string;
  let operator: string;
  let ds: DataSource;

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
    const { getDataSourceToken } = await import('@nestjs/typeorm');
    ds = app.get<DataSource>(getDataSourceToken());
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

  it('ente: pagine dei rami di Amministrazione Trasparente, usate da «dove cercarlo»', async () => {
    const ramo = 'Disposizioni generali › Atti generali';
    const ente = { tipo: 'comune', nome: 'Comune di Prova', atUrl: 'https://prova.example/trasparenza', fineMandato: null };
    const rami = { [ramo]: 'https://prova.example/trasparenza/atti-generali' };
    expect((await send('PUT', '/fonti/ente', admin, { ...ente, atRami: { [ramo]: 'javascript:alert(1)' } })).status).toBe(400);
    expect((await send('PUT', '/fonti/ente', admin, { ...ente, atRami: { 'Ramo inventato': 'https://prova.example/x' } })).status).toBe(400);
    expect((await send('PUT', '/fonti/ente', admin, { ...ente, atRami: ['https://prova.example/x'] })).status).toBe(400);
    expect((await send('PUT', '/fonti/ente', admin, { ...ente, atRami: rami })).status).toBe(200);
    expect((await api<EnteResponse>('/fonti/ente', operator)).body.ente).toMatchObject({ atRami: rami });
    const statuto = (await api<ChecklistResponse>('/fonti/checklist', operator)).body.items.find((i) => i.key === 'statuto')!;
    expect(statuto.dove).toEqual({ ramo, url: rami[ramo] });
    // Senza atRami nel corpo: i rami salvati si cancellano (PUT sostituisce tutto).
    expect((await send('PUT', '/fonti/ente', admin, ente)).status).toBe(200);
    expect((await api<EnteResponse>('/fonti/ente', operator)).body.ente?.atRami).toEqual({});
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

  it('note sui capitoli: solo admin, nota nuova chiude la precedente, conflitto, note valide per i capitoli citati', async () => {
    const nota = { tipo: 'E', capitolo: 90001, articolo: null, testo: 'Fondo accantonato, mai girato: incassato 0 normale.', validFrom: '2026-01-01', validTo: null };
    expect((await send('POST', '/fonti/note-capitoli', operator, nota)).status).toBe(403);
    expect((await send('POST', '/fonti/note-capitoli', admin, { ...nota, tipo: 'X' })).status).toBe(400);
    const a = await send<NotaCapitolo>('POST', '/fonti/note-capitoli', admin, nota);
    expect(a.status).toBe(201);
    expect((await send('POST', '/fonti/note-capitoli', admin, { ...nota, validFrom: '2025-06-01' })).status).toBe(409);
    const b = await send<NotaCapitolo>('POST', '/fonti/note-capitoli', admin, { ...nota, testo: 'Nuova indicazione.', validFrom: '2026-07-01' });
    expect(b.status).toBe(201);
    const list = (await api<NotaCapitolo[]>('/fonti/note-capitoli', operator)).body.filter((n) => n.capitolo === 90001);
    expect(list.map((n) => [n.validFrom, n.validTo])).toEqual([['2026-01-01', '2026-06-30'], ['2026-07-01', null]]);
    await send('POST', '/fonti/note-capitoli', admin, { tipo: 'S', capitolo: 90002, articolo: 3, testo: 'Solo articolo 3.', validFrom: '2026-01-01', validTo: null });

    const notes = app.get(ChapterNotesService);
    const testi = async (refs: Parameters<ChapterNotesService['forRefs']>[0], date: string) => (await notes.forRefs(refs, date)).map((n) => n.testo);
    expect(await testi([{ tipo: 'E', capitolo: 90001, articolo: 0 }], '2026-03-01')).toEqual([nota.testo]);
    expect(await testi([{ tipo: 'E', capitolo: 90001, articolo: 0 }], '2026-12-11')).toEqual(['Nuova indicazione.']);
    expect(await testi([{ tipo: 'S', capitolo: 90001, articolo: 0 }], '2026-12-11')).toEqual([]);
    expect(await testi([{ tipo: 'S', capitolo: 90002, articolo: 0 }], '2026-12-11')).toEqual([]);
    expect(await testi([{ tipo: 'S', capitolo: 90002, articolo: 3 }], '2026-12-11')).toEqual(['Solo articolo 3.']);
    expect(await testi([{ tipo: 'S', capitolo: 90002, articolo: null }], '2026-12-11')).toEqual(['Solo articolo 3.']);

    expect((await send('DELETE', `/fonti/note-capitoli/${b.body.id}`, operator)).status).toBe(403);
    expect((await send('DELETE', `/fonti/note-capitoli/${b.body.id}`, admin)).status).toBe(204);
    expect((await send('DELETE', `/fonti/note-capitoli/${b.body.id}`, admin)).status).toBe(404);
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
  const VER = { organ: 'deliberazione del Consiglio comunale', actDate: '2024-01-01' };
  const fonte = async (payload: unknown) => (await send<Fonte>('POST', '/fonti', admin, payload)).body;
  const ver = (id: string, payload: Record<string, unknown>) => send<FonteVersione>('POST', `/fonti/${id}/versioni`, admin, { ...VER, ...payload });

  it('fonti: da catalogo, proprie, incarichi esclusi, doppioni, cancellazione', async () => {
    expect((await send('POST', '/fonti', operator, { catalogKey: 'statuto' })).status).toBe(403);
    const st = await send<Fonte>('POST', '/fonti', admin, { catalogKey: 'statuto' });
    expect(st.status).toBe(201);
    expect(st.body).toMatchObject({ catalogKey: 'statuto', name: 'Statuto', validity: 'continua', textRequired: true, versionCount: 0 });
    expect((await send('POST', '/fonti', admin, { catalogKey: 'statuto' })).status).toBe(409);
    expect((await send('POST', '/fonti', admin, { catalogKey: 'rpct' })).status).toBe(400);
    expect((await send('POST', '/fonti', admin, { catalogKey: 'inesistente' })).status).toBe(400);
    expect((await send('POST', '/fonti', admin, { name: 'Piano neve', area: 'organizzazione', validity: 'incarico', textRequired: false })).status).toBe(400);
    const own = await send<Fonte>('POST', '/fonti', admin, { name: 'Piano neve', area: 'organizzazione', validity: 'continua', textRequired: false });
    expect(own.status).toBe(201);
    const patched = await send<Fonte>('PATCH', `/fonti/${own.body.id}`, admin, { notApplicableReason: 'nessuna nevicata', atUrl: 'https://prova.example/neve' });
    expect(patched.body).toMatchObject({ notApplicableReason: 'nessuna nevicata', atUrl: 'https://prova.example/neve' });
    expect((await api<Fonte[]>('/fonti', operator)).status).toBe(200);
    expect((await ver(own.body.id, { number: '1', validFrom: '2024-01-01' })).status).toBe(201);
    expect((await api<Fonte[]>('/fonti', operator)).body.find((f) => f.id === own.body.id)!.versionCount).toBe(1);
    expect((await send('DELETE', `/fonti/${own.body.id}`, admin)).status).toBe(409);
    expect((await send('DELETE', `/fonti/${st.body.id}`, admin)).status).toBe(204);
  });

  it('continua: chiusura automatica, sovrapposizioni, date invertite, parallelo', async () => {
    const f = await fonte({ catalogKey: 'regolamento_contabilita' });
    const v1 = await ver(f.id, { number: '10', validFrom: '2024-01-01' });
    const v2 = await ver(f.id, { number: '20', validFrom: '2026-02-01', actDate: '2026-01-20' });
    expect(v2.status).toBe(201);
    const list = (await api<FonteVersione[]>(`/fonti/${f.id}/versioni`, operator)).body;
    expect(list.find((v) => v.id === v1.body.id)!.validTo).toBe('2026-01-31');
    const clash = await ver(f.id, { number: '30', validFrom: '2025-06-01' });
    expect(clash.status).toBe(409);
    expect(JSON.stringify(clash.body)).toContain('in vigore dal 01/01/2024');
    expect((await send('PUT', `/fonti/versioni/${v2.body.id}`, admin, { ...VER, number: '20', validFrom: '2026-02-01', validTo: '2026-01-01' })).status).toBe(400);
    // Cancellando l'ultima la precedente torna aperta.
    expect((await send('DELETE', `/fonti/versioni/${v2.body.id}`, admin)).status).toBe(204);
    expect((await api<FonteVersione[]>(`/fonti/${f.id}/versioni`, operator)).body.find((v) => v.id === v1.body.id)!.validTo).toBeNull();

    const g = await fonte({ catalogKey: 'regolamento_consiglio' });
    const both = await Promise.all([ver(g.id, { number: '1', validFrom: '2025-03-01' }), ver(g.id, { number: '2', validFrom: '2025-03-01' })]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('periodo e atti annuali: anni obbligatori, sostituzioni nella stessa fonte', async () => {
    const dup = await fonte({ catalogKey: 'dup' });
    expect((await ver(dup.id, { number: '5', validFrom: '2025-12-20' })).status).toBe(400);
    expect((await ver(dup.id, { number: '5', validFrom: '2025-12-20', periodFrom: 2026, periodTo: 2025 })).status).toBe(400);
    const d26 = await ver(dup.id, { number: '5', validFrom: '2025-12-20', periodFrom: 2026 });
    expect(d26.body).toMatchObject({ periodFrom: 2026, periodTo: 2028 });
    const rend = await fonte({ catalogKey: 'rendiconto' });
    const r25 = await ver(rend.id, { number: '9', validFrom: '2026-04-28', periodFrom: 2025 });
    expect(r25.status).toBe(201);
    expect((await ver(rend.id, { number: '11', validFrom: '2026-05-10', periodFrom: 2025 })).status).toBe(409);
    expect((await ver(rend.id, { number: '11', validFrom: '2026-05-10', periodFrom: 2025, replacesId: r25.body.id })).status).toBe(201);
    expect((await ver(dup.id, { number: '7', validFrom: '2026-01-10', periodFrom: 2026, replacesId: r25.body.id })).status).toBe(400);
    expect((await ver(dup.id, { number: '7', validFrom: '2026-01-10', periodFrom: 2026, replacesId: d26.body.id })).status).toBe(201);
  });

  it('testo: documento collegato, valid_from sincronizzata, conflitto senza modifiche', async () => {
    const doc = async (kind: string) => {
      const id = randomUUID();
      await ds.query(`INSERT INTO documents (id, kind, title, source, created_by) VALUES ($1, $2, 'Piano di prova', 'upload', 'admin')`, [id, kind]);
      return id;
    };
    const docVer = async (documentId: string, validFrom: string, status: 'published' | 'draft') => {
      const id = randomUUID();
      await ds.query(
        `INSERT INTO document_versions (id, document_id, valid_from, status, markdown, source_hash, created_by, published_at) VALUES ($1, $2, $3, $4, '', $5, 'admin', ${status === 'published' ? 'now()' : 'NULL'})`,
        [id, documentId, validFrom, status, '0'.repeat(64)],
      );
      return id;
    };
    const validFromOf = async (id: string) =>
      ((await ds.query(`SELECT to_char(valid_from, 'YYYY-MM-DD') AS d FROM document_versions WHERE id = $1`, [id])) as { d: string }[])[0]!.d;

    const piao = await fonte({ catalogKey: 'piao' });
    const legge = await doc('legge');
    expect((await send('PATCH', `/fonti/${piao.id}`, admin, { documentId: legge })).status).toBe(400);
    const d = await doc('piano');
    expect((await send<Fonte>('PATCH', `/fonti/${piao.id}`, admin, { documentId: d })).body.documentId).toBe(d);
    const other = await docVer(await doc('regolamento'), '2026-01-01', 'published');
    expect((await ver(piao.id, { number: '3', validFrom: '2026-01-31', periodFrom: 2026, documentVersionId: other })).status).toBe(400);

    const dv25 = await docVer(d, '2025-01-01', 'published');
    const dv26 = await docVer(d, '2026-01-01', 'published');
    const p25 = await ver(piao.id, { number: '2', validFrom: '2025-01-30', periodFrom: 2025, documentVersionId: dv25 });
    expect(p25.status).toBe(201);
    expect(await validFromOf(dv25)).toBe('2025-01-30');
    const p26 = await ver(piao.id, { number: '3', validFrom: '2026-01-31', periodFrom: 2026, documentVersionId: dv26 });
    expect(p26.status).toBe(201);
    expect(await validFromOf(dv26)).toBe('2026-01-31');
    const put = await send('PUT', `/fonti/versioni/${p26.body.id}`, admin, { ...VER, number: '3', validFrom: '2025-01-30', periodFrom: 2026, documentVersionId: dv26 });
    expect(put.status).toBe(409);
    expect(await validFromOf(dv26)).toBe('2026-01-31');
    expect((await api<FonteVersione[]>(`/fonti/${piao.id}/versioni`, operator)).body.find((v) => v.id === p26.body.id)!.validFrom).toBe('2026-01-31');
  });

  it('incarichi: sovrapposizioni per struttura, interim, ruoli, revoca, parallelo', async () => {
    const unit = (await send<OrgUnitInfo>('POST', '/fonti/strutture', admin, { code: '05', name: 'Opere pubbliche', validFrom: '2024-01-01' })).body;
    const A = { actType: 'decreto del Sindaco', actNumber: '12', actDate: '2024-12-20' };
    const inc = (p: Record<string, unknown>) => send<Incarico & { conflictId?: string }>('POST', '/fonti/incarichi', admin, { ...A, ...p });

    expect((await send('POST', '/fonti/incarichi', operator, { ...A, role: 'rpct', person: 'X', validFrom: '2025-01-01' })).status).toBe(403);
    const first = await inc({ role: 'dirigente', person: 'Mario Rossi', orgUnitId: unit.id, validFrom: '2025-01-01', validTo: '2027-12-31' });
    expect(first.status).toBe(201);
    const second = await inc({ role: 'dirigente', person: 'Anna Bianchi', orgUnitId: unit.id, validFrom: '2026-06-01' });
    expect(second.status).toBe(409);
    expect(JSON.stringify(second.body)).toContain(first.body.id);
    expect(JSON.stringify(second.body)).toContain('dal 01/01/2025');
    // Stessa struttura, responsabile non dirigente: stessa copertura, conflitto.
    expect((await inc({ role: 'responsabile_servizio', person: 'Anna Bianchi', orgUnitId: unit.id, validFrom: '2026-06-01' })).status).toBe(409);
    expect((await inc({ role: 'dirigente', person: 'Anna Bianchi', orgUnitId: unit.id, interim: true, validFrom: '2026-06-01', validTo: '2026-08-31' })).status).toBe(201);
    expect((await inc({ role: 'altro', person: 'Luca Verdi', validFrom: '2025-01-01' })).status).toBe(400);
    expect((await inc({ role: 'altro', roleLabel: 'Mobility manager', person: 'Luca Verdi', validFrom: '2025-01-01' })).status).toBe(201);
    expect((await inc({ role: 'dirigente', person: 'Luca Verdi', validFrom: '2025-01-01' })).status).toBe(400);
    expect((await inc({ role: 'dirigente', person: 'Luca Verdi', orgUnitId: unit.id, validFrom: '2025-01-01', validTo: '2024-12-31' })).status).toBe(400);

    const active = async (d: string) => (await api<Incarico[]>(`/fonti/incarichi?data=${d}&ruolo=dirigente`, operator)).body.filter((a) => !a.interim).map((a) => a.person);
    expect(await active('2026-03-01')).toEqual(['Mario Rossi']);
    const put = await send<Incarico>('PUT', `/fonti/incarichi/${first.body.id}`, admin, {
      ...A,
      role: 'dirigente',
      person: 'Mario Rossi',
      orgUnitId: unit.id,
      validFrom: '2025-01-01',
      validTo: '2027-12-31',
      revokedOn: '2026-03-01',
      revokedByAct: 'decreto del Sindaco n. 3 del 25/02/2026',
    });
    expect(put.status).toBe(200);
    expect(await active('2026-02-28')).toEqual(['Mario Rossi']);
    expect(await active('2026-03-01')).toEqual([]);
    // Dopo la revoca la struttura è libera.
    expect((await inc({ role: 'dirigente', person: 'Anna Bianchi', orgUnitId: unit.id, validFrom: '2026-03-01' })).status).toBe(201);

    const both = await Promise.all([inc({ role: 'rpct', person: 'P1', validFrom: '2025-01-01' }), inc({ role: 'rpct', person: 'P2', validFrom: '2025-06-01' })]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    // Collegio dei revisori: più componenti ammessi.
    expect((await inc({ role: 'revisore', person: 'R1', validFrom: '2025-01-01' })).status).toBe(201);
    expect((await inc({ role: 'revisore', person: 'R2', validFrom: '2025-01-01' })).status).toBe(201);
    expect((await send('DELETE', `/fonti/strutture/${unit.id}`, admin)).status).toBe(409);
  });

  it('checklist e vigenti alla data', async () => {
    const bil = await fonte({ catalogKey: 'bilancio_previsione' });
    expect((await ver(bil.id, { number: '80', actDate: '2024-12-20', validFrom: '2025-01-20', periodFrom: 2025 })).status).toBe(201);
    const c = await api<ChecklistResponse>('/fonti/checklist?data=2026-03-10', operator);
    expect(c.status).toBe(200);
    const b = c.body.items.find((i) => i.key === 'bilancio_previsione')!;
    expect(b.stato).toBe('continuita');
    expect(b.avvisi.join(' ')).toMatch(/esercizio provvisorio/);
    expect(c.body.ente?.tipo).toBe('comune');

    const v = await api<VigentiResponse>('/fonti/vigenti?data=2026-03-10', operator);
    expect(v.body.fonti.find((f) => f.key === 'bilancio_previsione')!.citazione).toBe(
      'deliberazione del Consiglio comunale n. 80 del 20/12/2024 di approvazione del bilancio di previsione 2025-2027',
    );
    expect(v.body.incarichi.some((a) => a.role === 'dirigente' && a.person === 'Anna Bianchi' && a.citazione.includes('Opere pubbliche'))).toBe(true);
    expect((await api<VigentiResponse>('/fonti/vigenti?data=2026-03-10&area=incarichi', operator)).body.fonti.every((f) => f.area === 'incarichi')).toBe(true);
    expect((await api('/fonti/checklist?data=2026-02-30', operator)).status).toBe(400);
    expect((await api('/fonti/vigenti?area=boh', operator)).status).toBe(400);
  });

  it('revisione I-1: modifica di valida_dal di una continua sposta la chiusura della precedente', async () => {
    const f = await fonte({ catalogKey: 'regolamento_uffici' });
    const v1 = (await ver(f.id, { number: '1', validFrom: '2020-01-01' })).body;
    const v2 = (await ver(f.id, { number: '2', validFrom: '2024-03-01' })).body;
    const v1To = async () => (await api<FonteVersione[]>(`/fonti/${f.id}/versioni`, operator)).body.find((v) => v.id === v1.id)!.validTo;
    expect(await v1To()).toBe('2024-02-29');
    expect((await send('PUT', `/fonti/versioni/${v2.id}`, admin, { ...VER, number: '2', validFrom: '2024-04-01' })).status).toBe(200);
    expect(await v1To()).toBe('2024-03-31');
    expect((await send('PUT', `/fonti/versioni/${v2.id}`, admin, { ...VER, number: '2', validFrom: '2024-02-01' })).status).toBe(200);
    expect(await v1To()).toBe('2024-01-31');
    // Prima dell'inizio della precedente: sovrapposizione vera.
    expect((await send('PUT', `/fonti/versioni/${v2.id}`, admin, { ...VER, number: '2', validFrom: '2019-06-01' })).status).toBe(409);
  });

  it('revisione I-2: periodo, stessa valida_dal e stesso periodo in parallelo → una sola', async () => {
    const f = await fonte({ catalogKey: 'peg' });
    const both = await Promise.all([
      ver(f.id, { number: '5', validFrom: '2025-12-20', periodFrom: 2026 }),
      ver(f.id, { number: '6', validFrom: '2025-12-20', periodFrom: 2026 }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('revisione I-3: ruolo unico con struttura indicata resta unico', async () => {
    const unit = (await send<OrgUnitInfo>('POST', '/fonti/strutture', admin, { code: '03', name: 'Finanziario', validFrom: '2024-01-01' })).body;
    const A = { actType: 'decreto del Sindaco', actNumber: '9', actDate: '2025-01-01' };
    expect((await send('POST', '/fonti/incarichi', admin, { ...A, role: 'dpo', person: 'D1', validFrom: '2025-01-01' })).status).toBe(201);
    expect((await send('POST', '/fonti/incarichi', admin, { ...A, role: 'dpo', person: 'D2', orgUnitId: unit.id, validFrom: '2025-06-01' })).status).toBe(409);
  });

  it('minori: cancellando una versione non si riapre la precedente chiusa a mano', async () => {
    const f = await fonte({ catalogKey: 'regolamento_entrate' });
    const v1 = await ver(f.id, { number: '1', validFrom: '2024-01-01', validTo: '2024-12-31' });
    const v2 = await ver(f.id, { number: '2', validFrom: '2025-01-01', actDate: '2024-12-20' });
    expect((await send('DELETE', `/fonti/versioni/${v2.body.id}`, admin)).status).toBe(204);
    expect((await api<FonteVersione[]>(`/fonti/${f.id}/versioni`, operator)).body.find((v) => v.id === v1.body.id)!.validTo).toBe('2024-12-31');
  });

  it('minori: cancellando la versione di mezzo la prima passa alla terza, che poi la trascina', async () => {
    const f = await fonte({ catalogKey: 'regolamento_contributi' });
    const v1 = await ver(f.id, { number: '1', validFrom: '2020-01-01' });
    const v2 = await ver(f.id, { number: '2', validFrom: '2022-01-01' });
    const v3 = await ver(f.id, { number: '3', validFrom: '2024-01-01' });
    expect((await send('DELETE', `/fonti/versioni/${v2.body.id}`, admin)).status).toBe(204);
    const to1 = async () => (await api<FonteVersione[]>(`/fonti/${f.id}/versioni`, operator)).body.find((v) => v.id === v1.body.id)!.validTo;
    expect(await to1()).toBe('2023-12-31');
    expect((await send('PUT', `/fonti/versioni/${v3.body.id}`, admin, { ...VER, number: '3', validFrom: '2024-06-01' })).status).toBe(200);
    expect(await to1()).toBe('2024-05-31');
  });

  it('minori: fonti proprie, spazi interni ignorati nel nome', async () => {
    const p = { name: 'Regolamento del verde pubblico', area: 'statuto_regolamenti', validity: 'continua' };
    expect((await send('POST', '/fonti', admin, p)).status).toBe(201);
    expect((await send('POST', '/fonti', admin, { ...p, name: 'Regolamento  del verde   pubblico' })).status).toBe(409);
  });

  it('minori: popolazione oltre il limite → 400, non 500', async () => {
    expect((await send('POST', '/fonti/ente/dati', admin, { asOf: '2020-12-31', population: 3_000_000_000 })).status).toBe(400);
  });

  it('minori: fonti proprie con lo stesso nome → 409', async () => {
    const p = { name: 'Regolamento del mercato ittico', area: 'statuto_regolamenti', validity: 'continua' };
    expect((await send('POST', '/fonti', admin, p)).status).toBe(201);
    expect((await send('POST', '/fonti', admin, { ...p, name: 'regolamento del mercato ittico ' })).status).toBe(409);
  });

  it('minori: un documento collegato a una sola fonte; data della bozza collegata gestita dalla fonte', async () => {
    const docId = randomUUID();
    await ds.query(`INSERT INTO documents (id, kind, title, source, created_by) VALUES ($1, 'regolamento', 'Regolamento di prova', 'upload', 'admin')`, [docId]);
    const a = await fonte({ catalogKey: 'regolamento_incentivi' });
    const b = await fonte({ catalogKey: 'regolamento_controlli' });
    expect((await send('PATCH', `/fonti/${a.id}`, admin, { documentId: docId })).status).toBe(200);
    expect((await send('PATCH', `/fonti/${b.id}`, admin, { documentId: docId })).status).toBe(409);

    const dv = randomUUID();
    await ds.query(
      `INSERT INTO document_versions (id, document_id, valid_from, status, markdown, source_hash, created_by) VALUES ($1, $2, NULL, 'draft', 'testo', $3, 'admin')`,
      [dv, docId, '0'.repeat(64)],
    );
    expect((await ver(a.id, { number: '4', validFrom: '2025-03-01', documentVersionId: dv })).status).toBe(201);
    expect((await send('PUT', `/norme/versioni/${dv}`, admin, { validFrom: '2025-05-01' })).status).toBe(409);
    expect((await send('PUT', `/norme/versioni/${dv}`, admin, { validFrom: '2025-03-01', markdown: 'testo nuovo' })).status).toBe(200);
    // La bozza dice a quale fonte è legata: data bloccata, cancellazione e pubblicazione riportano lì.
    const draft = (await api<NormaDraft>(`/norme/versioni/${dv}`, admin)).body;
    expect(draft.fonte).toMatchObject({ sourceId: a.id, name: a.name, organ: expect.any(String), number: '4' });
    const free = randomUUID();
    await ds.query(
      `INSERT INTO document_versions (id, document_id, valid_from, status, markdown, source_hash, created_by) VALUES ($1, $2, NULL, 'draft', 'altro', $3, 'admin')`,
      [free, docId, '1'.repeat(64)],
    );
    expect((await api<NormaDraft>(`/norme/versioni/${free}`, admin)).body.fonte).toBeNull();
  });

  it('documento collegato archiviato: segnalato e scollegabile anche con versioni collegate', async () => {
    const docId = randomUUID();
    await ds.query(`INSERT INTO documents (id, kind, title, source, created_by) VALUES ($1, 'regolamento', 'Regolamento archiviato', 'upload', 'admin')`, [docId]);
    const f = await fonte({ catalogKey: 'regolamento_polizia_locale' });
    expect((await send('PATCH', `/fonti/${f.id}`, admin, { documentId: docId })).status).toBe(200);
    const dv = randomUUID();
    await ds.query(
      `INSERT INTO document_versions (id, document_id, valid_from, status, markdown, source_hash, created_by) VALUES ($1, $2, NULL, 'draft', 'testo', $3, 'admin')`,
      [dv, docId, '2'.repeat(64)],
    );
    expect((await ver(f.id, { number: '7', validFrom: '2025-03-01', documentVersionId: dv })).status).toBe(201);
    // Documento attivo: con versioni collegate non si scollega.
    expect((await send('PATCH', `/fonti/${f.id}`, admin, { documentId: null })).status).toBe(409);
    await ds.query(`UPDATE documents SET archived_at = now() WHERE id = $1`, [docId]);
    const row = (await api<Fonte[]>('/fonti', operator)).body.find((x) => x.id === f.id);
    expect(row).toMatchObject({ documentId: docId, documentArchived: true });
    const off = await send<Fonte>('PATCH', `/fonti/${f.id}`, admin, { documentId: null });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ documentId: null, documentArchived: false });
    const vs = (await api<FonteVersione[]>(`/fonti/${f.id}/versioni`, operator)).body;
    expect(vs.every((v) => v.documentVersionId === null)).toBe(true);
  });

  it('minori: modifica di un incarico cancellato nel frattempo → 404, non 500', async () => {
    const A = { actType: 'decreto del Sindaco', actNumber: '1', actDate: '2025-01-01', role: 'revisore', person: 'R', validFrom: '2025-01-01' };
    const outer = vi.spyOn(ds.getRepository(Appointment), 'existsBy').mockResolvedValue(true);
    try {
      expect((await send('PUT', `/fonti/incarichi/${randomUUID()}`, admin, A)).status).toBe(404);
    } finally {
      outer.mockRestore();
    }
  });

  it('testo sostituito: la nuova bozza collegata alla versione fonte sostituisce alla pubblicazione il testo scollegato della stessa data', async () => {
    const docId = randomUUID();
    await ds.query(`INSERT INTO documents (id, kind, title, source, created_by) VALUES ($1, 'regolamento', 'Contabilità di prova', 'upload', 'admin')`, [docId]);
    const insertVer = async (status: 'published' | 'draft', validFrom: string | null, markdown: string) => {
      const id = randomUUID();
      await ds.query(
        `INSERT INTO document_versions (id, document_id, valid_from, status, markdown, source_hash, created_by, published_at) VALUES ($1, $2, $3, $4, $5, $6, 'admin', ${status === 'published' ? 'now()' : 'NULL'})`,
        [id, docId, validFrom, status, markdown, '0'.repeat(64)],
      );
      return id;
    };
    const status = async (id: string) => ((await ds.query(`SELECT status FROM document_versions WHERE id = $1`, [id])) as { status: string }[])[0]?.status ?? null;
    const old = await insertVer('published', '2024-05-01', '#### Art. 1\n\nTesto con errori');
    const f = await fonte({ catalogKey: 'regolamento_edilizio' });
    expect((await send('PATCH', `/fonti/${f.id}`, admin, { documentId: docId })).status).toBe(200);
    const v = await ver(f.id, { number: '9', validFrom: '2024-05-01', documentVersionId: old });
    expect(v.status).toBe(201);

    // Stessa data ma testo ancora collegato: nessuna sostituzione.
    const loose = await insertVer('draft', '2024-05-01', '#### Art. 1\n\nAltro');
    expect((await send('POST', `/norme/versioni/${loose}/pubblica`, admin)).status).toBe(409);
    await ds.query(`DELETE FROM document_versions WHERE id = $1`, [loose]);

    const fixed = await insertVer('draft', null, '#### Art. 1\n\nTesto corretto');
    const put = await send('PUT', `/fonti/versioni/${v.body.id}`, admin, { ...VER, number: '9', validFrom: '2024-05-01', documentVersionId: fixed });
    expect(put.body).toMatchObject({ documentVersionId: fixed });
    const pub = await send('POST', `/norme/versioni/${fixed}/pubblica`, admin);
    expect(pub.status).toBe(201);
    expect(await status(fixed)).toBe('published');
    expect(await status(old)).toBeNull();
    const vs = (await api<FonteVersione[]>(`/fonti/${f.id}/versioni`, admin)).body;
    expect(vs.find((x) => x.id === v.body.id)).toMatchObject({ documentVersionId: fixed, documentVersionStatus: 'published' });
  });

  it('revisione I-4: una versione di documento collegata a una sola versione fonte', async () => {
    const docId = randomUUID();
    await ds.query(`INSERT INTO documents (id, kind, title, source, created_by) VALUES ($1, 'regolamento', 'Codice di prova', 'upload', 'admin')`, [docId]);
    const dv = randomUUID();
    await ds.query(
      `INSERT INTO document_versions (id, document_id, valid_from, status, markdown, source_hash, created_by, published_at) VALUES ($1, $2, '2024-01-01', 'published', '', $3, 'admin', now())`,
      [dv, docId, '0'.repeat(64)],
    );
    const f = await fonte({ catalogKey: 'codice_comportamento' });
    expect((await send('PATCH', `/fonti/${f.id}`, admin, { documentId: docId })).status).toBe(200);
    expect((await ver(f.id, { number: '1', validFrom: '2024-01-01', documentVersionId: dv })).status).toBe(201);
    const second = await ver(f.id, { number: '2', validFrom: '2026-02-01', documentVersionId: dv });
    expect(second.status).toBe(409);
    const d = ((await ds.query(`SELECT to_char(valid_from, 'YYYY-MM-DD') AS d FROM document_versions WHERE id = $1`, [dv])) as { d: string }[])[0]!.d;
    expect(d).toBe('2024-01-01');
  });
});
