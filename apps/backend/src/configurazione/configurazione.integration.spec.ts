import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { DataSource } from 'typeorm';
import type { AuthResponse, ConfigurazioneRiepilogo, Fonte, FonteVersione, OrgUnitInfo } from '@attipa/shared-types';
import { createTempDatabase, migrateTestDatabase } from '../../vitest.global-setup.js';

type FileConfig = { formato: string; versione: number; esportato: string; migrazione: string; dati: Record<string, unknown[]> & { leggi: { urn: string; title: string }[] } };

/** Export e import della configurazione dell'ente su Postgres temporaneo: giro completo e casi di rifiuto. */
describe.skipIf(!process.env.DATABASE_URL)('configurazione dell\'ente', () => {
  let db: Awaited<ReturnType<typeof createTempDatabase>>;
  let app: INestApplication;
  let base: string;
  let admin: string;
  let operator: string;
  let ds: DataSource;

  const send = async <T = unknown>(method: string, path: string, token: string, payload?: unknown) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  const download = async (token: string) => fetch(`${base}/fonti/configurazione`, { headers: { Authorization: `Bearer ${token}` } });
  const upload = async (data: Buffer, query = '') => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(data)]), 'configurazione.json.gz');
    const res = await fetch(`${base}/fonti/configurazione${query}`, { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: form });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as ConfigurazioneRiepilogo & { message?: string } };
  };
  const exported = async () => {
    const res = await download(admin);
    expect(res.status).toBe(200);
    return JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8')) as FileConfig;
  };
  const CONFIG_TABLES = ['source_versions', 'sources', 'appointments', 'org_units', 'chapter_notes', 'entity_facts'];
  const wipe = async () => {
    for (const t of CONFIG_TABLES) await ds.query(`DELETE FROM ${t}`);
    await ds.query(`DELETE FROM documents WHERE source <> 'normattiva'`);
    await ds.query(`DELETE FROM app_settings WHERE key IN ('ente', 'assistente.contesto')`);
    await ds.query(`DELETE FROM law_imports`);
  };

  beforeAll(async () => {
    db = await createTempDatabase(process.env.DATABASE_URL!, 'configurazione');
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

  /** Configurazione di prova completa: ogni tabella esportata ha almeno una riga, con riferimenti incrociati. */
  async function seed() {
    expect((await send('PUT', '/fonti/ente', admin, { tipo: 'comune', nome: 'Comune di Prova', atUrl: 'https://prova.example/at', fineMandato: null })).status).toBe(200);
    expect((await send('POST', '/fonti/ente/dati', admin, { asOf: '2025-12-31', population: 50000, employees: 200, source: 'ISTAT' })).status).toBe(201);
    const unit = (await send<OrgUnitInfo>('POST', '/fonti/strutture', admin, { code: '03', name: 'Finanziario', validFrom: '2024-01-01' })).body;
    const A = { actType: 'decreto del Sindaco', actNumber: '9', actDate: '2025-01-01' };
    expect((await send('POST', '/fonti/incarichi', admin, { ...A, role: 'dirigente', person: 'Mario Rossi', orgUnitId: unit.id, validFrom: '2025-01-01' })).status).toBe(201);
    expect((await send('POST', '/fonti/note-capitoli', admin, { tipo: 'E', capitolo: 90001, articolo: null, testo: 'Fondo accantonato.', validFrom: '2026-01-01', validTo: null })).status).toBe(201);

    const docId = randomUUID();
    const pub = randomUUID();
    const draft = randomUUID();
    await ds.query(`INSERT INTO documents (id, kind, title, source, created_by) VALUES ($1, 'regolamento', 'Regolamento di contabilità di prova', 'upload', 'admin')`, [docId]);
    await ds.query(
      `INSERT INTO document_versions (id, document_id, valid_from, status, markdown, source_hash, created_by, original, original_name, original_type, published_at)
       VALUES ($1, $2, '2024-01-01', 'published', $3, $4, 'admin', $5, 'contabilita.pdf', 'pdf', now())`,
      [pub, docId, '## Art. 1 - Oggetto\n\nIl regolamento disciplina la contabilità dell\'ente.\n\n## Art. 2 - Bilancio\n\nIl bilancio è approvato dal consiglio.', '1'.repeat(64), Buffer.from('%PDF-1.4 prova\x00\xff', 'latin1')],
    );
    await ds.query(
      `INSERT INTO document_versions (id, document_id, valid_from, status, markdown, source_hash, created_by) VALUES ($1, $2, NULL, 'draft', 'bozza', $3, 'admin')`,
      [draft, docId, '2'.repeat(64)],
    );
    const src = (await send<Fonte>('POST', '/fonti', admin, { catalogKey: 'regolamento_contabilita' })).body;
    expect((await send('PATCH', `/fonti/${src.id}`, admin, { documentId: docId })).status).toBe(200);
    const VER = { organ: 'deliberazione del Consiglio comunale', actDate: '2024-01-01' };
    const v1 = (await send<FonteVersione>('POST', `/fonti/${src.id}/versioni`, admin, { ...VER, number: '1', validFrom: '2024-01-01', documentVersionId: pub })).body;
    expect((await send('POST', `/fonti/${src.id}/versioni`, admin, { ...VER, number: '2', actDate: '2025-01-01', validFrom: '2025-01-01', replacesId: v1.id })).status).toBe(201);

    // Leggi: una dal catalogo (si riscarica da sola), una aggiunta a mano (va rimessa in coda).
    await ds.query(
      `INSERT INTO documents (id, kind, title, source, normattiva_urn, origine, created_by) VALUES
       ($1, 'legge', 'Legge del catalogo', 'normattiva', 'urn:nir:stato:decreto.legislativo:2000-08-18;267', 'catalogo', 'catalogo'),
       ($2, 'legge', 'Legge regionale di prova', 'normattiva', 'urn:nir:stato:legge:2013-12-30;42', 'admin', 'admin')`,
      [randomUUID(), randomUUID()],
    );
  }

  it('solo admin esporta; il file contiene la configurazione, i testi dell\'ente e solo le leggi aggiunte a mano', async () => {
    await seed();
    expect((await download(operator)).status).toBe(403);
    const res = await download(admin);
    expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="attipa-configurazione-\d{4}-\d{2}-\d{2}\.json\.gz"/);
    const file = await exported();
    expect(file).toMatchObject({ formato: 'attipa-configurazione', versione: 1 });
    expect(file.migrazione).toMatch(/\d{13}$/);
    const { dati } = file;
    for (const k of ['entityFacts', 'orgUnits', 'appointments', 'chapterNotes', 'sources', 'documents']) expect(dati[k], k).toHaveLength(1);
    expect(dati['sourceVersions']).toHaveLength(2);
    expect(dati['documentVersions']).toHaveLength(2);
    expect(dati['settings']!.map((s) => (s as { key: string }).key)).toContain('ente');
    expect(dati.leggi).toEqual([{ urn: 'urn:nir:stato:legge:2013-12-30;42', title: 'Legge regionale di prova' }]);
    const pdf = (dati['documentVersions'] as { status: string; original: string | null }[]).find((v) => v.status === 'published')!;
    expect(Buffer.from(pdf.original!, 'base64').toString('latin1')).toBe('%PDF-1.4 prova\x00\xff');
  });

  it('import su un\'istanza già configurata: 409 con ciò che c\'è già, niente scritto', async () => {
    const file = gzipSync(JSON.stringify(await exported()));
    const r = await upload(file);
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/fonti/);
  });

  it('file non valido o di versione sconosciuta: 400; operatore 403', async () => {
    const before = await exported();
    await wipe();
    expect((await upload(Buffer.from('non gzip'))).status).toBe(400);
    expect((await upload(gzipSync('{"formato":"altro"}'))).status).toBe(400);
    expect((await upload(gzipSync(JSON.stringify({ ...before, versione: 2 })))).status).toBe(400);
    expect((await upload(gzipSync(JSON.stringify({ ...before, migrazione: 'Futura9999999999999' })))).status).toBe(400);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(gzipSync(JSON.stringify(before)))]), 'c.json.gz');
    expect((await fetch(`${base}/fonti/configurazione`, { method: 'POST', headers: { Authorization: `Bearer ${operator}` }, body: form })).status).toBe(403);
    const [{ n }] = (await ds.query(`SELECT count(*)::int AS n FROM sources`)) as { n: number }[];
    expect(n).toBe(0);

    // Anteprima: conteggi e avvisi, nessuna scrittura.
    const preview = await upload(gzipSync(JSON.stringify(before)), '?anteprima=true');
    expect(preview.status).toBe(201);
    expect(preview.body.conteggi).toMatchObject({ sources: 1, sourceVersions: 2, documents: 1, documentVersions: 2, appointments: 1 });
    expect(preview.body.leggi).toBe(1);
    expect(preview.body.applicato).toBe(false);
    const [{ m }] = (await ds.query(`SELECT count(*)::int AS m FROM sources`)) as { m: number }[];
    expect(m).toBe(0);

    // Applica: il nuovo export coincide con il file importato; testo cercabile, legge in coda.
    const done = await upload(gzipSync(JSON.stringify(before)));
    expect(done.status).toBe(201);
    expect(done.body.applicato).toBe(true);
    const after = await exported();
    expect(after.dati).toEqual(before.dati);
    const [{ c }] = (await ds.query(
      `SELECT count(*)::int AS c FROM document_chunks ch JOIN document_versions v ON v.id = ch.version_id WHERE v.status = 'published' AND v.original_name = 'contabilita.pdf'`,
    )) as { c: number }[];
    expect(c).toBeGreaterThan(0);
    const jobs = (await ds.query(`SELECT azione, chiave, origine FROM law_imports`)) as { azione: string; chiave: string; origine: string }[];
    expect(jobs).toEqual([{ azione: 'scarica', chiave: 'urn:nir:stato:legge:2013-12-30;42', origine: 'admin' }]);
  });
});
