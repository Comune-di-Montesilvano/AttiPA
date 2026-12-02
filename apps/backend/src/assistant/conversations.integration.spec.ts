import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import type { ConversationDetail, ConversationSummary, JwtOperatorPayload, RetentionSettings } from '@attipa/shared-types';
import { ConversationDocument } from '../entities/conversation-document.entity.js';
import { ConversationMessageRow } from '../entities/conversation-message.entity.js';
import { Conversation } from '../entities/conversation.entity.js';
import { createTempDatabase, migrateTestDatabase } from '../../vitest.global-setup.js';
import { ConversationsService } from './conversations.service.js';

/** App completa su Postgres temporaneo; due operatori fittizi (anna, bruno) e l'admin. */
describe.skipIf(!process.env.DATABASE_URL)('conversazioni salvate', () => {
  let db: Awaited<ReturnType<typeof createTempDatabase>>;
  let app: INestApplication;
  let base: string;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    db = await createTempDatabase(process.env.DATABASE_URL!, 'conv');
    await migrateTestDatabase(db.url);
    vi.stubEnv('DATABASE_URL', db.url);
    vi.stubEnv('LDAP_HOST', 'mock');
    vi.stubEnv('JWT_SECRET', 'x'.repeat(64));
    vi.stubEnv('TINN_GATEWAY_URL', 'http://127.0.0.1:9');
    const { AppModule } = await import('../app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    const jwt = app.get(JwtService);
    for (const [username, role] of [['anna', 'user'], ['bruno', 'user'], ['admin', 'admin']] as const) {
      const p: JwtOperatorPayload = { sub: username, username, displayName: username, role, type: 'operator' };
      tokens[username] = jwt.sign(p);
    }
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await db?.drop();
    vi.unstubAllEnvs();
  }, 60000);

  const as = (user: string) => (path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, { ...init, headers: { Authorization: `Bearer ${tokens[user]}`, 'Content-Type': 'application/json', ...init.headers } });
  const anna = as('anna');
  const bruno = as('bruno');
  const admin = as('admin');
  const intervista = { azione: 'scrivere', documenti: [{ tipo: 'determina' }, { tipo: 'capitolato' }] };
  const create = async (body: unknown = intervista, who = anna) => {
    const res = await who('/assistant/conversazioni', { method: 'POST', body: JSON.stringify({ intervista: body }) });
    expect(res.status).toBe(201);
    return (await res.json()) as ConversationDetail;
  };

  it('crea con intervista: titolo dai tipi, nessun messaggio né documento', async () => {
    const c = await create();
    expect(c.titolo).toBe('Determina + Capitolato');
    expect(c.intervista).toEqual(intervista);
    expect(c.messaggi).toEqual([]);
    expect(c.documenti).toEqual([]);
    expect(c.fissata).toBe(false);
    const altro = await create({ azione: 'revisionare', documenti: [{ tipo: 'altro', tipoLibero: 'Avviso pubblico' }] });
    expect(altro.titolo).toBe('Avviso pubblico');
    expect((await create({ azione: 'parere', documenti: [] })).titolo).toBe('Parere');
    expect((await create({ azione: 'scrivere', documenti: [] })).titolo).toBe('Conversazione');
    const got = (await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail;
    expect(got.id).toBe(c.id);
  });

  it('solo il proprietario: altri operatori e admin → 404', async () => {
    const c = await create();
    for (const who of [bruno, admin]) {
      expect((await who(`/assistant/conversazioni/${c.id}`)).status).toBe(404);
      expect((await who(`/assistant/conversazioni/${c.id}`, { method: 'PATCH', body: JSON.stringify({ fissata: true }) })).status).toBe(404);
      expect((await who(`/assistant/conversazioni/${c.id}`, { method: 'DELETE' })).status).toBe(404);
    }
    const list = (await (await bruno('/assistant/conversazioni')).json()) as ConversationSummary[];
    expect(list.map((x) => x.id)).not.toContain(c.id);
    expect((await anna(`/assistant/conversazioni/${randomUUID()}`)).status).toBe(404);
    expect((await anna('/assistant/conversazioni/non-uuid')).status).toBe(400);
    expect((await anna(`/assistant/conversazioni/${c.id}`)).status).toBe(200);
  });

  it('rinomina, fissa e sblocca; elenco con le fissate prima; 21ª fissata → 409', async () => {
    const a = await create(intervista, bruno);
    const b = await create(intervista, bruno);
    const pin = (id: string, fissata: boolean) => bruno(`/assistant/conversazioni/${id}`, { method: 'PATCH', body: JSON.stringify({ fissata }) });
    expect(((await (await pin(a.id, true)).json()) as ConversationSummary).fissata).toBe(true);
    const renamed = await bruno(`/assistant/conversazioni/${b.id}`, { method: 'PATCH', body: JSON.stringify({ titolo: 'Servizio pulizie' }) });
    expect(((await renamed.json()) as ConversationSummary).titolo).toBe('Servizio pulizie');
    const list = (await (await bruno('/assistant/conversazioni')).json()) as ConversationSummary[];
    expect(list[0]!.id).toBe(a.id);
    expect(list[1]!.id).toBe(b.id);
    expect((await pin(a.id, false)).status).toBe(200);
    for (let i = 0; i < 20; i++) expect((await pin((await create(intervista, bruno)).id, true)).status).toBe(200);
    const extra = await pin(b.id, true);
    expect(extra.status).toBe(409);
    expect(((await extra.json()) as { message: string }).message).toBe('massimo 20 conversazioni fissate');
    expect((await bruno(`/assistant/conversazioni/${b.id}`, { method: 'PATCH', body: JSON.stringify({ titolo: '' }) })).status).toBe(400);
  });

  it('cancellazione: la conversazione sparisce con messaggi e documenti', async () => {
    const c = await create();
    await seedChildren(c.id);
    expect((await anna(`/assistant/conversazioni/${c.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await anna(`/assistant/conversazioni/${c.id}`)).status).toBe(404);
    expect(await children(c.id)).toBe(0);
  });

  it('purge: non fissate oltre i mesi di conservazione, a cascata', async () => {
    const ds = app.get(DataSource);
    const now = new Date('2027-06-15T03:15:00Z');
    const old = await create();
    const pinned = await create();
    const recent = await create();
    await anna(`/assistant/conversazioni/${pinned.id}`, { method: 'PATCH', body: JSON.stringify({ fissata: true }) });
    await seedChildren(old.id);
    const sevenMonths = new Date('2026-11-14T00:00:00Z');
    await ds.getRepository(Conversation).update([old.id, pinned.id], { ultimaAttivita: sevenMonths });
    await ds.getRepository(Conversation).update(recent.id, { ultimaAttivita: new Date('2027-05-01T00:00:00Z') });
    const svc = app.get(ConversationsService);
    expect(await svc.purge(now)).toBeGreaterThanOrEqual(1);
    const ids = (await ds.getRepository(Conversation).find()).map((c) => c.id);
    expect(ids).not.toContain(old.id);
    expect(ids).toContain(pinned.id);
    expect(ids).toContain(recent.id);
    expect(await children(old.id)).toBe(0);

    // Conservazione a 3 mesi: ora anche quella di 45 giorni fa resta, quella di 4 mesi va.
    expect((await anna('/assistant/impostazioni/conservazione', { method: 'PUT', body: JSON.stringify({ mesi: 3 }) })).status).toBe(403);
    const put = await admin('/assistant/impostazioni/conservazione', { method: 'PUT', body: JSON.stringify({ mesi: 3 }) });
    expect(put.status).toBe(200);
    expect(((await put.json()) as RetentionSettings).mesi).toBe(3);
    expect(((await (await anna('/assistant/impostazioni/conservazione')).json()) as RetentionSettings).mesi).toBe(3);
    await ds.getRepository(Conversation).update(recent.id, { ultimaAttivita: new Date('2027-02-01T00:00:00Z') });
    await svc.purge(now);
    expect(await ds.getRepository(Conversation).existsBy({ id: recent.id })).toBe(false);
    expect((await admin('/assistant/impostazioni/conservazione', { method: 'PUT', body: JSON.stringify({ mesi: 'tanti' }) })).status).toBe(400);
  });

  it('DTO: azione o tipo fuori elenco, tipoLibero lungo, troppi documenti → 400', async () => {
    const post = (body: unknown) => anna('/assistant/conversazioni', { method: 'POST', body: JSON.stringify({ intervista: body }) });
    expect((await post({ azione: 'firmare', documenti: [] })).status).toBe(400);
    expect((await post({ azione: 'scrivere', documenti: [{ tipo: 'contratto' }] })).status).toBe(400);
    expect((await post({ azione: 'scrivere', documenti: [{ tipo: 'altro', tipoLibero: 'x'.repeat(81) }] })).status).toBe(400);
    expect((await post({ azione: 'scrivere', documenti: Array.from({ length: 6 }, () => ({ tipo: 'determina' })) })).status).toBe(400);
    expect((await post({ azione: 'scrivere', documenti: [{ tipo: 'determina', extra: 1 }] })).status).toBe(400);
    expect((await post(undefined)).status).toBe(400);
  });

  async function seedChildren(id: string): Promise<void> {
    const ds = app.get(DataSource);
    await ds.getRepository(ConversationMessageRow).insert({ id: randomUUID(), conversazione: id, ordine: 1, ruolo: 'user', contenuto: 'testo di prova' });
    await ds.getRepository(ConversationDocument).insert({
      id: randomUUID(),
      conversazione: id,
      numero: 1,
      tipo: 'determina',
      azione: 'scrivere',
      formato: 'markdown',
      markdown: '# Bozza',
    });
  }

  async function children(id: string): Promise<number> {
    const ds = app.get(DataSource);
    return (
      (await ds.getRepository(ConversationMessageRow).countBy({ conversazione: id })) +
      (await ds.getRepository(ConversationDocument).countBy({ conversazione: id }))
    );
  }
});
