import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Logger, ValidationPipe, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import type { AssistantRun, ConversationDetail, ConversationMessage, ConversationSummary, JwtOperatorPayload, QueuedMessage, RetentionSettings } from '@attipa/shared-types';
import { LlmService } from '../llm/llm.service.js';
import { LlmAbortedError, LlmError, type ChatRequest, type ChatResult } from '../llm/llm.types.js';
import { ContextSettingsService } from '../tools/context-settings.service.js';
import { ConversationDocument } from '../entities/conversation-document.entity.js';
import { ConversationMessageRow } from '../entities/conversation-message.entity.js';
import { AssistantRunRow } from '../entities/assistant-run.entity.js';
import { RunsService } from './runs.service.js';
import { AssistantService } from './assistant.service.js';
import { ConversationQueueRow } from '../entities/conversation-queue.entity.js';
import { Conversation } from '../entities/conversation.entity.js';
import { createTempDatabase, migrateTestDatabase } from '../../vitest.global-setup.js';
import { ConversationsService, fallbackTitle } from './conversations.service.js';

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

  const chat = async (who = anna) => {
    const res = await who('/assistant/conversazioni', { method: 'POST', body: JSON.stringify({ tipo: 'chat' }) });
    expect(res.status).toBe(201);
    return (await res.json()) as ConversationDetail;
  };
  const ids = async (q: string) => ((await (await anna(`/assistant/conversazioni${q}`)).json()) as ConversationSummary[]).map((x) => x.id);

  it("chat: creata senza intervista, titolo provvisorio, solo nell'elenco chat", async () => {
    const c = await chat();
    expect(c).toMatchObject({ tipo: 'chat', intervista: null, titolo: 'Nuova conversazione', messaggi: [], documenti: [] });
    const a = await create();
    expect(a.tipo).toBe('atto');
    expect(await ids('?tipo=chat')).toContain(c.id);
    expect(await ids('?tipo=chat')).not.toContain(a.id);
    expect(await ids('?tipo=atto')).toContain(a.id);
    expect(await ids('?tipo=atto')).not.toContain(c.id);
    expect(await ids('')).toEqual(expect.arrayContaining([a.id, c.id]));
    expect((await anna('/assistant/conversazioni', { method: 'POST', body: JSON.stringify({}) })).status).toBe(400);
    expect((await anna('/assistant/conversazioni?tipo=altro')).status).toBe(400);
  });

  it('trasforma in atto: documenti già caricati prendono tipo e attività, messaggi restano', async () => {
    const c = await chat();
    const ds = app.get(DataSource);
    await ds.query('UPDATE conversations SET documenti_creati = 1 WHERE id = $1', [c.id]);
    await ds.getRepository(ConversationDocument).insert({
      id: randomUUID(), conversazione: c.id, numero: 1, tipo: 'altro', tipoLibero: 'verbale.pdf', azione: 'parere', formato: 'markdown',
      originale: Buffer.from('Testo'), markdown: 'Testo', paragrafi: [{ n: 1, testo: 'Testo', modificabile: true }], nomeFile: 'verbale.pdf',
    });
    await ds.getRepository(ConversationMessageRow).insert({ id: randomUUID(), conversazione: c.id, ordine: 1, ruolo: 'user', contenuto: 'domanda' });
    const toAct = (id: string, body: unknown, who = anna) => who(`/assistant/conversazioni/${id}/atto`, { method: 'POST', body: JSON.stringify({ intervista: body }) });
    const few = await toAct(c.id, { azione: 'revisionare', documenti: [] });
    expect(few.status).toBe(400);
    expect(((await few.json()) as { message: string }).message).toBe('indica tutti i documenti già caricati');
    expect((await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail).toMatchObject({ tipo: 'chat' });
    expect((await toAct(c.id, intervista, bruno)).status).toBe(404);
    const res = await toAct(c.id, { azione: 'revisionare', documenti: [{ tipo: 'determina' }, { tipo: 'capitolato' }] });
    expect(res.status).toBe(201);
    const d = (await res.json()) as ConversationDetail;
    expect(d).toMatchObject({ tipo: 'atto', titolo: 'Determina + Capitolato', intervista: { azione: 'revisionare' } });
    expect(d.documenti[0]).toMatchObject({ numero: 1, tipo: 'determina', tipoLibero: null, azione: 'revisionare' });
    expect(d.messaggi.map((m) => m.contenuto)).toEqual(['domanda']);
    const again = await toAct(c.id, intervista);
    expect(again.status).toBe(409);
    expect(((await again.json()) as { message: string }).message).toBe('la conversazione è già un atto');
  });

  it("trasforma in atto rifiutata mentre l'assistente risponde", async () => {
    const c = await chat();
    const ds = app.get(DataSource);
    await ds.query('UPDATE conversations SET in_corso_dal = now() WHERE id = $1', [c.id]);
    const res = await anna(`/assistant/conversazioni/${c.id}/atto`, { method: 'POST', body: JSON.stringify({ intervista }) });
    expect(res.status).toBe(409);
    expect((await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail).toMatchObject({ tipo: 'chat' });
  });

  it('fissa mentre il modello scrive il titolo: il titolo nuovo resta', async () => {
    const c = await chat();
    const svc = app.get(ConversationsService);
    const stale = await svc.entity('anna', c.id);
    await app.get(DataSource).query(`UPDATE conversations SET titolo = 'Titolo dal modello' WHERE id = $1`, [c.id]);
    vi.spyOn(svc, 'entity').mockResolvedValueOnce(stale);
    const out = await svc.update('anna', c.id, { fissata: true });
    expect(out).toMatchObject({ fissata: true, titolo: 'Titolo dal modello' });
    expect((await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail).toMatchObject({ titolo: 'Titolo dal modello', fissata: true });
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

  describe('messaggi', () => {
    const requests: ChatRequest[] = [];
    let replies: ((req: ChatRequest) => ChatResult | Promise<ChatResult>)[] = [];
    const text = (content: string) => () => ({ content, toolCalls: [] });
    const call = (name: string, args: Record<string, unknown>) => () => ({ content: '', toolCalls: [{ id: `c${requests.length}`, name, arguments: args }] });
    const send = (id: string, testo: string, who = anna) =>
      who(`/assistant/conversazioni/${id}/messaggi`, { method: 'POST', body: JSON.stringify({ testo }) });
    const draft = async (id: string, azione: 'scrivere' | 'revisionare', markdown = 'Premesso che\n\nVisto') => {
      const ds = app.get(DataSource);
      await ds.query('UPDATE conversations SET documenti_creati = documenti_creati + 1 WHERE id = $1', [id]);
      await ds.getRepository(ConversationDocument).insert({
        id: randomUUID(),
        conversazione: id,
        numero: 1,
        tipo: 'determina',
        azione,
        formato: 'markdown',
        originale: Buffer.from(markdown),
        markdown,
        paragrafi: markdown.split('\n\n').map((testo, i) => ({ n: i + 1, testo, modificabile: true })),
      });
    };

    beforeAll(() => {
      vi.spyOn(app.get(LlmService), 'chat').mockImplementation(async (req: ChatRequest) => {
        // Revisione critica: qui il modello conferma la bozza (né registrata né presa dalla coda preparata).
        const last = req.messages.at(-1);
        if (last?.role === 'user' && last.content.startsWith('Revisione della bozza')) {
          return { content: req.messages.at(-2)!.content, toolCalls: [] };
        }
        requests.push(structuredClone({ ...req, onDelta: undefined, onReasoning: undefined, signal: undefined }));
        const next = replies.shift();
        if (!next) throw new Error('nessuna risposta preparata');
        return next(req);
      });
    });

    it('messaggio → risposta salvata con gli strumenti; ultima attività aggiornata', async () => {
      const c = await create();
      await app.get(DataSource).getRepository(Conversation).update(c.id, { ultimaAttivita: new Date('2026-01-01T00:00:00Z') });
      // Atto: ragiona a ogni passo; la revisione (nel mock) conferma la bozza.
      replies = [call('norme_elenco', {}), text('Servono oggetto e importo.')];
      const res = await send(c.id, 'Scriviamo la determina');
      expect(res.status).toBe(201);
      const m = (await res.json()) as ConversationMessage;
      expect(m).toMatchObject({ ruolo: 'assistant', contenuto: 'Servono oggetto e importo.', modifiche: [] });
      expect(m.steps.map((s) => s.tool)).toEqual(['norme_elenco']);
      const system = requests.at(-1)!.messages[1]!.content;
      expect(system).toContain('Pratica: Determina + Capitolato.');
      expect(system).toContain('Documenti: nessuno.');
      expect(requests.at(-2)!.tools!.some((t) => t.name.startsWith('documento_'))).toBe(false);
      expect(requests.at(-1)).toMatchObject({ thinking: true });
      const got = (await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail;
      expect(got.messaggi.map((x) => [x.ruolo, x.contenuto])).toEqual([
        ['user', 'Scriviamo la determina'],
        ['assistant', 'Servono oggetto e importo.'],
      ]);
      expect(got.messaggi[1]!.steps).toHaveLength(1);
      expect(new Date(got.ultimaAttivita).getFullYear()).toBeGreaterThan(2026 - 1);
      expect(got.ultimaAttivita > '2026-01-02').toBe(true);
    });

    it('modello non raggiungibile: 503 e nessun messaggio orfano, il reinvio non duplica la domanda', async () => {
      const c = await create();
      replies = [call('norme_elenco', {}), () => { throw new LlmError('Modello non raggiungibile (UND_ERR_SOCKET)'); }];
      expect((await send(c.id, 'Scriviamo la determina')).status).toBe(503);
      let got = (await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail;
      expect(got.messaggi).toEqual([]);
      replies = [text('Servono oggetto e importo.')];
      expect((await send(c.id, 'Scriviamo la determina')).status).toBe(201);
      got = (await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail;
      expect(got.messaggi.map((x) => x.ruolo)).toEqual(['user', 'assistant']);
    });

    it('modello caduto dopo una modifica al documento: la domanda resta (spiega la modifica, niente reinvio doppio)', async () => {
      const c = await create();
      await draft(c.id, 'scrivere');
      replies = [call('documento_sostituisci', { n: 2, testo: 'Visto il bilancio' }), () => { throw new LlmError('Modello non raggiungibile'); }];
      expect((await send(c.id, 'cambia il secondo paragrafo')).status).toBe(503);
      const got = (await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail;
      expect(got.messaggi.map((x) => [x.ruolo, x.contenuto])).toEqual([['user', 'cambia il secondo paragrafo']]);
    });

    it('cancellazione della domanda fallita: resta il 503 originale e la conversazione non resta bloccata', async () => {
      const c = await create();
      const repo = app.get(DataSource).getRepository(ConversationMessageRow);
      const spy = vi.spyOn(repo, 'delete').mockRejectedValueOnce(new Error('DB giù'));
      replies = [() => { throw new LlmError('Modello non raggiungibile'); }];
      expect((await send(c.id, 'prima')).status).toBe(503);
      spy.mockRestore();
      replies = [text('ok')];
      expect((await send(c.id, 'seconda')).status).toBe(201);
    });

    it('documento_sostituisci: modifica nel messaggio e nel registro', async () => {
      const c = await create();
      await draft(c.id, 'scrivere');
      replies = [call('documento_sostituisci', { n: 2, testo: 'Visto il bilancio' }), text('Fatto.')];
      const m = (await (await send(c.id, 'cambia il secondo paragrafo')).json()) as ConversationMessage;
      expect(requests.at(-1)!.tools!.map((t) => t.name)).toContain('documento_sostituisci');
      expect(m.modifiche).toEqual([{ documento: 1, op: 'sostituisci', n: 2, prima: 'Visto', dopo: 'Visto il bilancio' }]);
      const got = (await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail;
      expect(got.documenti[0]!.modifiche).toBe(1);
    });

    it('due invii insieme: uno 409; finita la risposta il successivo passa', async () => {
      const c = await create();
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      replies = [async () => (await gate, { content: 'bozza', toolCalls: [] }), text('primo')];
      const first = send(c.id, 'uno');
      await new Promise((r) => setTimeout(r, 300));
      const second = await send(c.id, 'due');
      expect(second.status).toBe(409);
      expect(((await second.json()) as { message: string }).message).toBe("l'assistente sta già rispondendo in questa conversazione");
      release();
      expect((await first).status).toBe(201);
      replies = [text('bozza'), text('terzo')];
      expect((await send(c.id, 'tre')).status).toBe(201);
      // Il modello che fallisce sblocca comunque la conversazione.
      replies = [];
      expect((await send(c.id, 'quattro')).status).toBe(500);
      replies = [text('bozza'), text('cinque')];
      expect((await send(c.id, 'cinque')).status).toBe(201);
    });

    it('revisione: dopo approva un solo giro di modifiche', async () => {
      const c = await create({ azione: 'revisionare', documenti: [{ tipo: 'determina' }] });
      await draft(c.id, 'revisionare');
      expect((await anna(`/assistant/conversazioni/${c.id}/documenti/1/approva`, { method: 'POST' })).status).toBe(201);
      replies = [call('documento_sostituisci', { n: 1, testo: 'Premesso che il servizio' }), text('Corretto.')];
      expect(((await (await send(c.id, 'applica')).json()) as ConversationMessage).modifiche).toHaveLength(1);
      replies = [call('documento_sostituisci', { n: 1, testo: 'Altro' }), text('Non posso.')];
      const m = (await (await send(c.id, 'ancora')).json()) as ConversationMessage;
      expect(m.modifiche).toEqual([]);
      expect(m.steps[0]!.error).toBe("correzioni non ancora approvate dall'operatore: elenca le osservazioni");
    });

    it("revisione: approvazione data mentre l'assistente risponde vale per il giro dopo", async () => {
      const c = await create({ azione: 'revisionare', documenti: [{ tipo: 'determina' }] });
      await draft(c.id, 'revisionare');
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      replies = [async () => (await gate, { content: 'Osservazioni.', toolCalls: [] })];
      const first = send(c.id, 'rivedi');
      await new Promise((r) => setTimeout(r, 300));
      expect((await anna(`/assistant/conversazioni/${c.id}/documenti/1/approva`, { method: 'POST' })).status).toBe(201);
      release();
      expect((await first).status).toBe(201);
      replies = [call('documento_sostituisci', { n: 1, testo: 'Premesso che il servizio' }), text('Corretto.')];
      expect(((await (await send(c.id, 'applica')).json()) as ConversationMessage).modifiche).toHaveLength(1);
    });

    it('strumenti di modifica offerti solo se un documento si può modificare', async () => {
      const names = () => requests.at(-1)!.tools!.map((t) => t.name);
      const c = await create({ azione: 'revisionare', documenti: [{ tipo: 'determina' }] });
      await draft(c.id, 'revisionare');
      replies = [text('Osservazioni.')];
      await send(c.id, 'rivedi');
      expect(names()).toContain('documento_leggi');
      expect(names()).not.toContain('documento_sostituisci');
      await anna(`/assistant/conversazioni/${c.id}/documenti/1/approva`, { method: 'POST' });
      replies = [text('Pronto.')];
      await send(c.id, 'applica');
      expect(names()).toContain('documento_sostituisci');
    });

    it("revisione: un giro fallito a metà consuma comunque l'approvazione", async () => {
      const c = await create({ azione: 'revisionare', documenti: [{ tipo: 'determina' }] });
      await draft(c.id, 'revisionare');
      expect((await anna(`/assistant/conversazioni/${c.id}/documenti/1/approva`, { method: 'POST' })).status).toBe(201);
      // Il modello modifica e poi cade: il giro fallisce dopo la modifica.
      replies = [call('documento_sostituisci', { n: 1, testo: 'Premesso che il servizio' })];
      expect((await send(c.id, 'applica')).status).toBe(500);
      replies = [call('documento_sostituisci', { n: 1, testo: 'Altro' }), text('Non posso.')];
      const m = (await (await send(c.id, 'ancora')).json()) as ConversationMessage;
      expect(m.modifiche).toEqual([]);
      expect(m.steps[0]!.error).toBe("correzioni non ancora approvate dall'operatore: elenca le osservazioni");
    });

    const titleOf = async (id: string) => ((await (await anna(`/assistant/conversazioni/${id}`)).json()) as ConversationDetail).titolo;
    const titled = async (id: string) => {
      for (let i = 0; i < 50 && (await titleOf(id)) === 'Nuova conversazione'; i++) await new Promise((r) => setTimeout(r, 50));
      return titleOf(id);
    };

    it("chat: titolo dal modello dopo la prima risposta, una volta sola; prompt senza intervista", async () => {
      const c = await chat();
      await draft(c.id, 'revisionare');
      replies = [text('Risposta.'), text('"Spese di pulizia 2027"')];
      const before = requests.length;
      expect((await send(c.id, 'Quanto abbiamo speso per le pulizie?')).status).toBe(201);
      const [main, title] = requests.slice(before);
      expect(main!.messages[1]!.content).not.toContain('Pratica:');
      expect(main!.messages[1]!.content).toContain('Allegati (sola lettura');
      expect(main!.tools!.filter((t) => t.name.startsWith('documento_')).map((t) => t.name)).toEqual(['documento_elenco', 'documento_leggi', 'documento_cerca']);
      expect(title!.tools).toBeUndefined();
      expect(title!.messages.at(-1)!.content).toBe('Quanto abbiamo speso per le pulizie?');
      expect(await titled(c.id)).toBe('Spese di pulizia 2027');
      replies = [text('Altro.')];
      const n = requests.length;
      expect((await send(c.id, 'E nel 2026?')).status).toBe(201);
      expect(requests.length - n).toBe(1);
      expect(requests.at(-1)!.thinking).toBe(true);
    });

    it("chat: titolo di riserva se il modello fallisce; titolo dell'operatore mai toccato", async () => {
      const c = await chat();
      replies = [text('Risposta.')];
      expect((await send(c.id, 'Quanto resta da impegnare sul capitolo delle pulizie degli uffici comunali?')).status).toBe(201);
      expect(await titled(c.id)).toBe(fallbackTitle('Quanto resta da impegnare sul capitolo delle pulizie degli uffici comunali?'));
      const r = await chat();
      await anna(`/assistant/conversazioni/${r.id}`, { method: 'PATCH', body: JSON.stringify({ titolo: 'Pulizie' }) });
      replies = [text('Risposta.'), text('Altro titolo')];
      expect((await send(r.id, 'domanda')).status).toBe(201);
      await new Promise((res) => setTimeout(res, 300));
      expect(await titleOf(r.id)).toBe('Pulizie');
    });

    it('chat: la risposta non aspetta il titolo', async () => {
      const c = await chat();
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      replies = [text('Risposta.'), async () => (await gate, { content: 'Titolo lento', toolCalls: [] })];
      const res = await Promise.race([send(c.id, 'domanda'), new Promise<null>((r) => setTimeout(() => r(null), 2000))]);
      expect(res?.status).toBe(201);
      release();
      expect(await titled(c.id)).toBe('Titolo lento');
    });

    it('chat: primo invio fallito, il titolo arriva al successivo', async () => {
      const c = await chat();
      replies = [];
      expect((await send(c.id, 'prima')).status).toBe(500);
      replies = [text('Risposta.'), text('Titolo dopo errore')];
      expect((await send(c.id, 'seconda')).status).toBe(201);
      expect(await titled(c.id)).toBe('Titolo dopo errore');
    });

    it('streaming: eventi SSE (passo, testo, fine) e messaggio salvato come nella rotta JSON', async () => {
      const c = await chat();
      await app.get(DataSource).getRepository(Conversation).update(c.id, { titolo: 'Fissato' });
      replies = [call('tinn_info', {}), (req) => (req.onDelta?.('Risposta.'), { content: 'Risposta.', toolCalls: [] })];
      const res = await anna(`/assistant/conversazioni/${c.id}/messaggi/stream`, { method: 'POST', body: JSON.stringify({ testo: 'data backup?' }) });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const events = (await res.text())
        .split('\n\n')
        .filter((b) => b.startsWith('data: '))
        .map((b) => JSON.parse(b.slice(6)) as { tipo: string; messaggio?: ConversationMessage });
      // Una «chiamata» (token, durata) dopo ogni chiamata al modello.
      expect(events.map((e) => e.tipo)).toEqual(['chiamata', 'passo', 'testo', 'chiamata', 'fine']);
      expect(events[4]!.messaggio).toMatchObject({ ruolo: 'assistant', contenuto: 'Risposta.' });
      const detail = (await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail;
      expect(detail.messaggi.at(-1)).toMatchObject({ contenuto: 'Risposta.' });
    });

    it('streaming: ragionamento live e token per chiamata, salvati sul messaggio', async () => {
      const c = await chat();
      await app.get(DataSource).getRepository(Conversation).update(c.id, { titolo: 'Fissato' });
      replies = [
        (req) => (req.onReasoning?.('Penso'), { content: 'Ok.', toolCalls: [], usage: { prompt: 10, completion: 5, reasoning: 3 }, finishReason: 'stop' }),
      ];
      const res = await anna(`/assistant/conversazioni/${c.id}/messaggi/stream`, { method: 'POST', body: JSON.stringify({ testo: 'ciao' }) });
      const events = (await res.text())
        .split('\n\n')
        .filter((b) => b.startsWith('data: '))
        .map((b) => JSON.parse(b.slice(6)) as Record<string, unknown>);
      expect(events).toContainEqual({ tipo: 'ragionamento', delta: 'Penso' });
      const uso = { promptTokens: 10, completionTokens: 5, reasoningTokens: 3, fine: 'stop' };
      expect(events.find((e) => e.tipo === 'chiamata')).toMatchObject({ chiamata: uso });
      const detail = (await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail;
      expect(detail.messaggi.at(-1)!.uso).toEqual([{ ...uso, durataMs: expect.any(Number) }]);
    });

    it('interrompi: la chiamata in corso si ferma, resta la domanda con «risposta interrotta»', async () => {
      const c = await chat();
      await app.get(DataSource).getRepository(Conversation).update(c.id, { titolo: 'Fissato' });
      replies = [call('tinn_info', {}), (req) => new Promise<ChatResult>((_r, reject) => req.signal!.addEventListener('abort', () => reject(new LlmAbortedError())))];
      const n = requests.length;
      const pending = send(c.id, 'domanda lunga');
      for (let i = 0; i < 100 && requests.length < n + 2; i++) await new Promise((r) => setTimeout(r, 20));
      expect((await bruno(`/assistant/conversazioni/${c.id}/interrompi`, { method: 'POST' })).status).toBe(404);
      expect((await anna(`/assistant/conversazioni/${c.id}/interrompi`, { method: 'POST' })).status).toBe(204);
      const res = await pending;
      expect(res.status).toBe(201);
      const m = (await res.json()) as ConversationMessage;
      expect(m.contenuto).toBe("Risposta interrotta dall'operatore.");
      expect(m.steps.map((s) => s.tool)).toEqual(['tinn_info']);
      const got = (await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail;
      expect(got.messaggi.map((x) => x.ruolo)).toEqual(['user', 'assistant']);
      expect((await anna(`/assistant/conversazioni/${c.id}/interrompi`, { method: 'POST' })).status).toBe(409);
    });

    it('streaming: conversazione occupata → 409 prima dello stream', async () => {
      const c = await chat();
      await app.get(DataSource).query('UPDATE conversations SET in_corso_dal = now() WHERE id = $1', [c.id]);
      const res = await anna(`/assistant/conversazioni/${c.id}/messaggi/stream`, { method: 'POST', body: JSON.stringify({ testo: 'x' }) });
      expect(res.status).toBe(409);
      await app.get(DataSource).query('UPDATE conversations SET in_corso_dal = NULL WHERE id = $1', [c.id]);
    });

    describe('coda e giri sul server', () => {
      const until = async (cond: () => Promise<boolean>, ms = 5000) => {
        for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (await cond()) return;
        throw new Error('condizione non raggiunta');
      };
      const detail = async (id: string) => (await (await anna(`/assistant/conversazioni/${id}`)).json()) as ConversationDetail;
      const enqueue = async (id: string, testo: string, who = anna) => who(`/assistant/conversazioni/${id}/coda`, { method: 'POST', body: JSON.stringify({ testo }) });
      const fixedChat = async () => {
        const c = await chat();
        await app.get(DataSource).getRepository(Conversation).update(c.id, { titolo: 'Fissato' });
        return c;
      };
      /** Risposta che resta in attesa finché il test non la sblocca (o l'operatore interrompe). */
      const gate = (content: string, reasoning?: string) => {
        let open!: () => void;
        const opened = new Promise<void>((r) => (open = r));
        const reply = (req: ChatRequest) =>
          new Promise<ChatResult>((resolve, reject) => {
            if (reasoning) req.onReasoning?.(reasoning);
            req.signal?.addEventListener('abort', () => reject(new LlmAbortedError()));
            void opened.then(() => resolve({ content, toolCalls: [] }));
          });
        return { reply, open: () => open() };
      };
      const started = (n: number) => until(async () => requests.length > n);

      it('modello libero: il messaggio in coda parte subito; giro salvato con il ragionamento', async () => {
        const c = await fixedChat();
        replies = [(req) => (req.onReasoning?.('Penso al capitolo'), { content: 'Ciao', toolCalls: [] })];
        const res = await enqueue(c.id, 'Domanda');
        expect(res.status).toBe(201);
        expect(await res.json()).toMatchObject({ testo: 'Domanda' });
        await until(async () => (await detail(c.id)).messaggi.length === 2);
        const d = await detail(c.id);
        expect(d.coda).toEqual([]);
        expect(d.messaggi.map((m) => m.contenuto)).toEqual(['Domanda', 'Ciao']);
        const giroId = d.messaggi[1]!.giroId!;
        const giro = (await (await anna(`/assistant/conversazioni/${c.id}/giri/${giroId}`)).json()) as AssistantRun;
        expect(giro).toMatchObject({ stato: 'finito', domanda: 'Domanda', messaggioId: d.messaggi[1]!.id, errore: null });
        expect(giro.chiamate[0]).toMatchObject({ ragionamento: 'Penso al capitolo', info: { fine: null } });
        expect((await bruno(`/assistant/conversazioni/${c.id}/giri/${giroId}`)).status).toBe(404);
      });

      it('durante un giro i messaggi aspettano, poi partono uniti in uno solo', async () => {
        const c = await fixedChat();
        const g = gate('Prima');
        replies = [g.reply, text('Seconda')];
        const n = requests.length;
        await enqueue(c.id, 'A');
        await started(n);
        await enqueue(c.id, 'B');
        await enqueue(c.id, 'C');
        expect((await detail(c.id)).coda.map((q) => q.testo)).toEqual(['B', 'C']);
        g.open();
        await until(async () => (await detail(c.id)).messaggi.length === 4);
        const d = await detail(c.id);
        expect(d.messaggi.map((m) => m.contenuto)).toEqual(['A', 'Prima', 'B\n\nC', 'Seconda']);
        expect(d.coda).toEqual([]);
      });

      it('togli dalla coda: solo il proprietario; già tolto → 404', async () => {
        const c = await fixedChat();
        const g = gate('Prima');
        replies = [g.reply];
        const n = requests.length;
        await enqueue(c.id, 'A');
        await started(n);
        const q = (await (await enqueue(c.id, 'B')).json()) as QueuedMessage;
        expect((await bruno(`/assistant/conversazioni/${c.id}/coda/${q.id}`, { method: 'DELETE' })).status).toBe(404);
        expect((await anna(`/assistant/conversazioni/${c.id}/coda/${q.id}`, { method: 'DELETE' })).status).toBe(204);
        expect((await anna(`/assistant/conversazioni/${c.id}/coda/${q.id}`, { method: 'DELETE' })).status).toBe(404);
        g.open();
        await until(async () => (await detail(c.id)).messaggi.length === 2);
        await new Promise((r) => setTimeout(r, 100));
        expect((await detail(c.id)).messaggi).toHaveLength(2);
      });

      it('invia subito: il giro in corso si interrompe e parte la coda', async () => {
        const c = await fixedChat();
        replies = [gate('mai').reply, text('Risposta a B')];
        const n = requests.length;
        await enqueue(c.id, 'A');
        await started(n);
        await enqueue(c.id, 'B');
        expect((await bruno(`/assistant/conversazioni/${c.id}/coda/invia-subito`, { method: 'POST' })).status).toBe(404);
        expect((await anna(`/assistant/conversazioni/${c.id}/coda/invia-subito`, { method: 'POST' })).status).toBe(204);
        await until(async () => (await detail(c.id)).messaggi.length === 4);
        const d = await detail(c.id);
        expect(d.messaggi.map((m) => m.contenuto)).toEqual(['A', "Risposta interrotta dall'operatore.", 'B', 'Risposta a B']);
        const giro = (await (await anna(`/assistant/conversazioni/${c.id}/giri/${d.messaggi[1]!.giroId}`)).json()) as AssistantRun;
        expect(giro.stato).toBe('interrotto');
      });

      it('interrompi con messaggi in coda: la coda resta finché non si invia', async () => {
        const c = await fixedChat();
        replies = [gate('mai').reply, text('Risposta a B')];
        const n = requests.length;
        await enqueue(c.id, 'A');
        await started(n);
        await enqueue(c.id, 'B');
        expect((await anna(`/assistant/conversazioni/${c.id}/interrompi`, { method: 'POST' })).status).toBe(204);
        await until(async () => (await detail(c.id)).messaggi.length === 2);
        await new Promise((r) => setTimeout(r, 150));
        expect((await detail(c.id)).coda.map((q) => q.testo)).toEqual(['B']);
        expect((await anna(`/assistant/conversazioni/${c.id}/coda/invia-subito`, { method: 'POST' })).status).toBe(204);
        await until(async () => (await detail(c.id)).messaggi.length === 4);
        expect((await detail(c.id)).messaggi.at(-1)!.contenuto).toBe('Risposta a B');
      });

      it('modello caduto: il messaggio torna in coda (non riparte da solo), il giro in errore resta visibile', async () => {
        const c = await fixedChat();
        replies = [(req) => (req.onReasoning?.('Inizio'), Promise.reject(new LlmError('Modello non raggiungibile (UND_ERR_SOCKET)')))];
        await enqueue(c.id, 'A');
        await until(async () => (await detail(c.id)).giriFalliti.length === 1);
        const n = requests.length;
        await new Promise((r) => setTimeout(r, 150));
        expect(requests.length).toBe(n);
        const d = await detail(c.id);
        expect(d.messaggi).toEqual([]);
        expect(d.coda.map((q) => q.testo)).toEqual(['A']);
        expect(d.giriFalliti[0]).toMatchObject({ stato: 'errore', domanda: 'A', errore: expect.stringContaining('non raggiungibile') });
        const giro = (await (await anna(`/assistant/conversazioni/${c.id}/giri/${d.giriFalliti[0]!.id}`)).json()) as AssistantRun;
        expect(giro.chiamate[0]!.ragionamento).toBe('Inizio');
      });

      it('una sola chat mai inviata per operatore: «Nuova» riapre quella, con il testo in scrittura', async () => {
        const ds = app.get(DataSource);
        // Partenza pulita: chat vuote lasciate dai test precedenti.
        await ds.query(`DELETE FROM conversations c WHERE c.tipo = 'chat' AND NOT EXISTS (SELECT 1 FROM conversation_messages m WHERE m.conversazione = c.id)`);
        const a = await chat();
        await anna(`/assistant/conversazioni/${a.id}/bozza`, { method: 'PUT', body: JSON.stringify({ testo: 'Ricerca capitoli' }) });
        const again = await chat();
        expect(again.id).toBe(a.id);
        expect(again.bozza).toBe('Ricerca capitoli');
        expect((await chat(bruno)).id).not.toBe(a.id);
        replies = [text('Ok')];
        await enqueue(a.id, 'Domanda');
        await until(async () => (await detail(a.id)).messaggi.length === 2);
        // Inviata: non è più una bozza, «Nuova» ne apre un'altra.
        const next = await chat();
        expect(next.id).not.toBe(a.id);
        expect(next.bozza).toBe('');
        // Rinominata (o fissata) dall'operatore: è sua, non una chat da riusare.
        await anna(`/assistant/conversazioni/${next.id}`, { method: 'PATCH', body: JSON.stringify({ titolo: 'Appunti' }) });
        expect((await chat()).id).not.toBe(next.id);
      });

      it('bozza del messaggio: salvata sul server, solo dal proprietario, resta dopo un invio', async () => {
        const c = await fixedChat();
        const put = (testo: unknown, who = anna) =>
          who(`/assistant/conversazioni/${c.id}/bozza`, { method: 'PUT', body: JSON.stringify({ testo }) });
        expect((await detail(c.id)).bozza).toBe('');
        expect((await put('Determina per il servizio')).status).toBe(204);
        expect((await detail(c.id)).bozza).toBe('Determina per il servizio');
        expect((await put('altro', bruno)).status).toBe(404);
        expect((await put('x'.repeat(8001))).status).toBe(400);
        expect((await put(3)).status).toBe(400);
        replies = [text('Ok')];
        await enqueue(c.id, 'Domanda');
        await until(async () => (await detail(c.id)).messaggi.length === 2);
        // L'invio non la tocca: la svuota la pagina (il testo inviato è in cronologia).
        expect((await detail(c.id)).bozza).toBe('Determina per il servizio');
        expect((await put('')).status).toBe(204);
        expect((await detail(c.id)).bozza).toBe('');
      });

      it('prompt al modello nel giro: salvato solo se attivo (dev), mai sul canale live', async () => {
        const llm = app.get(LlmService);
        const flag = vi.spyOn(llm, 'savePrompts', 'get').mockReturnValue(true);
        try {
          const c = await fixedChat();
          // Prima chiamata ferma (chiede uno strumento), la seconda parte a canale live già aperto.
          let open!: () => void;
          const opened = new Promise<void>((r) => (open = r));
          replies = [
            () => opened.then(() => ({ content: '', toolCalls: [{ id: 'c1', name: 'strumento_inesistente', arguments: {} }] })),
            text('Fatto'),
          ];
          const g = { open: () => open() };
          const n = requests.length;
          await enqueue(c.id, 'Quanto resta sul capitolo?');
          await started(n);
          const stop = new AbortController();
          const res = await anna(`/assistant/conversazioni/${c.id}/live`, { signal: stop.signal });
          const reader = res.body!.getReader();
          let raw = '';
          const reading = (async () => {
            for (;;) {
              const { value, done } = await reader.read();
              if (done) return;
              raw += new TextDecoder().decode(value);
              if (raw.includes('"tipo":"fine"')) return;
            }
          })();
          await until(async () => raw.includes('"tipo":"giro"'));
          g.open();
          await reading;
          stop.abort();
          expect(raw).not.toContain('"prompt"');
          const d = await detail(c.id);
          const giro = (await (await anna(`/assistant/conversazioni/${c.id}/giri/${d.messaggi[1]!.giroId!}`)).json()) as AssistantRun;
          const p = giro.chiamate[0]!.prompt!;
          expect(p.messaggi[0]!.ruolo).toBe('system');
          expect(p.messaggi.at(-1)).toEqual({ ruolo: 'user', testo: 'Quanto resta sul capitolo?' });
          expect(p.strumenti.length).toBeGreaterThan(0);
          expect(giro.chiamate[1]!.prompt!.messaggi.at(-1)).toMatchObject({ ruolo: 'tool' });
          flag.mockReturnValue(false);
          replies = [text('Ancora')];
          await enqueue(c.id, 'Seconda');
          await until(async () => (await detail(c.id)).messaggi.length === 4);
          const d2 = await detail(c.id);
          const giro2 = (await (await anna(`/assistant/conversazioni/${c.id}/giri/${d2.messaggi[3]!.giroId!}`)).json()) as AssistantRun;
          expect(giro2.chiamate.every((x) => !x.prompt)).toBe(true);
        } finally {
          flag.mockRestore();
        }
      });

      it('canale live: chi si collega a giro in corso riceve coda, stato completo e poi la fine', async () => {
        const c = await fixedChat();
        const g = gate('Fatto', 'Ragiono');
        replies = [g.reply];
        const n = requests.length;
        await enqueue(c.id, 'A');
        await started(n);
        expect((await bruno(`/assistant/conversazioni/${c.id}/live`)).status).toBe(404);
        const stop = new AbortController();
        const res = await anna(`/assistant/conversazioni/${c.id}/live`, { signal: stop.signal });
        expect(res.headers.get('content-type')).toContain('text/event-stream');
        const reader = res.body!.getReader();
        const events: { tipo: string; [k: string]: unknown }[] = [];
        let buf = '';
        const reading = (async () => {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) return;
            buf += new TextDecoder().decode(value);
            for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) {
              const line = buf.slice(0, i);
              if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)) as { tipo: string });
            }
            if (events.some((e) => e.tipo === 'fine')) return;
          }
        })();
        await until(async () => events.some((e) => e.tipo === 'giro'));
        g.open();
        await reading;
        stop.abort();
        expect(events[0]).toEqual({ tipo: 'coda', coda: [] });
        expect(events[1]).toMatchObject({ tipo: 'giro', giro: { stato: 'in_corso', domanda: 'A', chiamate: [{ info: null, ragionamento: 'Ragiono' }] } });
        expect(events.at(-1)).toMatchObject({ tipo: 'fine', messaggio: { contenuto: 'Fatto' } });
      });

      it('dopo un invio diretto la coda parte senza liberare la conversazione: un invio subito dopo aspetta', async () => {
        const c = await fixedChat();
        const g = gate('Prima');
        const h = gate('Seconda');
        replies = [g.reply, h.reply];
        const n = requests.length;
        const first = send(c.id, 'A');
        await started(n);
        await enqueue(c.id, 'B');
        g.open();
        expect((await first).status).toBe(201);
        expect((await send(c.id, 'D')).status).toBe(409);
        h.open();
        await until(async () => (await detail(c.id)).messaggi.length === 4);
        expect((await detail(c.id)).messaggi.map((m) => m.contenuto)).toEqual(['A', 'Prima', 'B', 'Seconda']);
      });

      it('errore dopo aver salvato la risposta: il giro resta riuscito e la coda non rimanda il messaggio', async () => {
        const c = await fixedChat();
        const touch = vi.spyOn(app.get(ConversationsService), 'touch').mockRejectedValueOnce(new Error('DB giù'));
        replies = [text('Fatto')];
        await enqueue(c.id, 'A');
        await until(async () => (await detail(c.id)).messaggi.length === 2);
        await new Promise((r) => setTimeout(r, 150));
        touch.mockRestore();
        const d = await detail(c.id);
        expect(d.messaggi.map((m) => m.contenuto)).toEqual(['A', 'Fatto']);
        expect(d.coda).toEqual([]);
        expect(d.giriFalliti).toEqual([]);
      });

      it('modello caduto dopo una modifica al documento: la domanda resta e non torna in coda', async () => {
        const c = await create();
        await draft(c.id, 'scrivere');
        replies = [call('documento_sostituisci', { n: 2, testo: 'Visto il bilancio' }), () => { throw new LlmError('Modello non raggiungibile'); }];
        await enqueue(c.id, 'cambia il secondo paragrafo');
        await until(async () => (await detail(c.id)).giriFalliti.length === 1);
        const d = await detail(c.id);
        expect(d.messaggi.map((m) => m.contenuto)).toEqual(['cambia il secondo paragrafo']);
        expect(d.coda).toEqual([]);
      });

      it('invia subito con la coda vuota: il giro in corso non si interrompe', async () => {
        const c = await fixedChat();
        const g = gate('Prima');
        replies = [g.reply];
        const n = requests.length;
        await enqueue(c.id, 'A');
        await started(n);
        expect((await anna(`/assistant/conversazioni/${c.id}/coda/invia-subito`, { method: 'POST' })).status).toBe(204);
        g.open();
        await until(async () => (await detail(c.id)).messaggi.length === 2);
        expect((await detail(c.id)).messaggi[1]!.contenuto).toBe('Prima');
      });

      it('riavvio con la conversazione rimasta occupata: la coda riparte', async () => {
        const c = await fixedChat();
        const ds = app.get(DataSource);
        // Solo questa coda: il riavvio riprende tutte quelle rimaste (anche dei test precedenti).
        await ds.query('DELETE FROM conversation_queue');
        await ds.getRepository(ConversationQueueRow).insert({ id: randomUUID(), conversazione: c.id, testo: 'A' });
        await ds.query('UPDATE conversations SET in_corso_dal = now() WHERE id = $1', [c.id]);
        replies = [text('Ripartito')];
        await app.get(AssistantService).onApplicationBootstrap();
        await until(async () => (await detail(c.id)).messaggi.length === 2);
        expect((await detail(c.id)).coda).toEqual([]);
      });

      it('backend riavviato: un giro rimasto in corso risulta in errore', async () => {
        const c = await fixedChat();
        const id = randomUUID();
        await app.get(DataSource).getRepository(AssistantRunRow).insert({ id, conversazione: c.id, stato: 'in_corso', domanda: 'A', inizio: new Date('2020-01-01') });
        await app.get(RunsService).onApplicationBootstrap();
        const giro = (await (await anna(`/assistant/conversazioni/${c.id}/giri/${id}`)).json()) as AssistantRun;
        expect(giro).toMatchObject({ stato: 'errore', errore: 'Backend riavviato durante la risposta' });
      });
    });

    it('atto: nessuna chiamata per il titolo', async () => {
      const c = await create();
      replies = [text('Ok.')];
      const n = requests.length;
      expect((await send(c.id, 'inizia')).status).toBe(201);
      // Una sola chiamata registrata (la revisione nel mock non lo è): nessuna per il titolo.
      expect(requests.slice(n).map((r) => r.thinking)).toEqual([true]);
      expect(((await (await anna(`/assistant/conversazioni/${c.id}`)).json()) as ConversationDetail).titolo).toBe('Determina + Capitolato');
    });

    const longConversation = async () => {
      const c = await create();
      const repo = app.get(DataSource).getRepository(ConversationMessageRow);
      for (let i = 1; i <= 6; i++) {
        await repo.insert({ id: randomUUID(), conversazione: c.id, ordine: i, ruolo: i % 2 ? 'user' : 'assistant', contenuto: `vecchio-${i} ` + 'x'.repeat(2500) });
      }
      return c;
    };
    const savedSummary = async (id: string) => {
      const repo = app.get(DataSource).getRepository(Conversation);
      for (let i = 0; i < 50 && !(await repo.findOneByOrFail({ id })).riassunto; i++) await new Promise((r) => setTimeout(r, 50));
      return repo.findOneByOrFail({ id });
    };

    it('conversazione lunga col profilo piccolo: risposta prima, riassunto dopo in background, poi solo i recenti', async () => {
      const c = await longConversation();
      await app.get(ContextSettingsService).save({ preset: 'piccolo' }, 'admin');
      try {
        replies = [text('Ok.'), text('Riassunto: importo 40.000,00 €.')];
        const before = requests.length;
        expect((await send(c.id, 'continuiamo')).status).toBe(201);
        const row = await savedSummary(c.id);
        expect(row.riassunto).toBe('Riassunto: importo 40.000,00 €.');
        expect(row.riassuntoFinoA).toBeGreaterThan(0);
        const [main, summary] = requests.slice(before);
        // Il giro che innesca il riassunto manda la storia intera (il server l'ha già letta nel giro prima).
        expect(main!.messages.map((m) => m.content).join(' ')).toContain('vecchio-1');
        expect(summary!.tools).toBeUndefined();
        expect(summary!.thinking).toBe(false);
        expect(summary!.messages[0]!.content).toContain('Riassumi in al più 1.500 caratteri');
        expect(summary!.messages.map((m) => m.content).join(' ')).toContain('vecchio-1');

        replies = [text('bozza'), text('Ok.')];
        const next = requests.length;
        expect((await send(c.id, 'ancora')).status).toBe(201);
        const second = requests[next]!;
        expect(second.messages[1]!.content).toContain('Riassunto della conversazione: Riassunto: importo 40.000,00 €.');
        expect(second.messages.map((m) => m.content).join(' ')).not.toContain('vecchio-1');
      } finally {
        await app.get(ContextSettingsService).save({ preset: 'medio' }, 'admin');
      }
    });

    it('storia oltre il doppio del limite (riassunti falliti): solo i recenti', async () => {
      const c = await create();
      const repo = app.get(DataSource).getRepository(ConversationMessageRow);
      for (let i = 1; i <= 8; i++) {
        await repo.insert({ id: randomUUID(), conversazione: c.id, ordine: i, ruolo: i % 2 ? 'user' : 'assistant', contenuto: `vecchio-${i} ` + 'x'.repeat(2500) });
      }
      await app.get(ContextSettingsService).save({ preset: 'piccolo' }, 'admin');
      try {
        replies = [text('bozza'), text('Ok.')];
        const before = requests.length;
        expect((await send(c.id, 'continuiamo')).status).toBe(201);
        const all = requests[before]!.messages.map((m) => m.content).join(' ');
        expect(all).not.toContain('vecchio-1 ');
        expect(all).toContain('continuiamo');
        await new Promise((r) => setTimeout(r, 200));
      } finally {
        await app.get(ContextSettingsService).save({ preset: 'medio' }, 'admin');
      }
    });

    // Risposte per tipo di richiesta: riassunto (prima riga «Riassumi…») o giro normale.
    const byKind = (summary: () => Promise<ChatResult>) =>
      Array.from({ length: 10 }, () => (req: ChatRequest) =>
        req.messages[0]!.content.startsWith('Riassumi') ? summary() : { content: 'Ok.', toolCalls: [] });
    const summaries = () => requests.filter((r) => r.messages[0]!.content.startsWith('Riassumi')).length;

    it('un solo incolla lungo: la storia precedente resta (non è un riassunto fallito)', async () => {
      const c = await create();
      const repo = app.get(DataSource).getRepository(ConversationMessageRow);
      await repo.insert({ id: randomUUID(), conversazione: c.id, ordine: 1, ruolo: 'user', contenuto: 'vecchio-1 ' + 'x'.repeat(4000) });
      await repo.insert({ id: randomUUID(), conversazione: c.id, ordine: 2, ruolo: 'assistant', contenuto: 'vecchio-2 ' + 'x'.repeat(8000) });
      await app.get(ContextSettingsService).save({ preset: 'piccolo' }, 'admin');
      try {
        replies = byKind(async () => ({ content: 'Riassunto.', toolCalls: [] }));
        const before = requests.length;
        expect((await send(c.id, 'incollato ' + 'x'.repeat(7_900))).status).toBe(201);
        expect(requests[before]!.messages.map((m) => m.content).join(' ')).toContain('vecchio-1');
        await savedSummary(c.id);
      } finally {
        await app.get(ContextSettingsService).save({ preset: 'medio' }, 'admin');
      }
    });

    it('due invii ravvicinati con un riassunto in corso: un solo riassunto', async () => {
      const c = await longConversation();
      await app.get(ContextSettingsService).save({ preset: 'piccolo' }, 'admin');
      try {
        let release!: () => void;
        const gate = new Promise<void>((r) => (release = r));
        replies = byKind(async () => (await gate, { content: 'Riassunto.', toolCalls: [] }));
        const before = summaries();
        expect((await send(c.id, 'primo')).status).toBe(201);
        expect((await send(c.id, 'secondo')).status).toBe(201);
        release();
        await savedSummary(c.id);
        expect(summaries() - before).toBe(1);
      } finally {
        await app.get(ContextSettingsService).save({ preset: 'medio' }, 'admin');
      }
    });

    it('riassunto fallito: il log dice il tipo di errore, mai il testo', async () => {
      const c = await longConversation();
      await app.get(ContextSettingsService).save({ preset: 'piccolo' }, 'admin');
      const warn = vi.spyOn(Logger.prototype, 'warn');
      try {
        replies = byKind(async () => {
          throw new TypeError('dettaglio-segreto');
        });
        expect((await send(c.id, 'continuiamo')).status).toBe(201);
        for (let i = 0; i < 50 && !warn.mock.calls.length; i++) await new Promise((r) => setTimeout(r, 50));
        const logged = warn.mock.calls.map((a) => String(a[0])).join(' ');
        expect(logged).toContain('TypeError');
        expect(logged).not.toContain('dettaglio-segreto');
      } finally {
        warn.mockRestore();
        await app.get(ContextSettingsService).save({ preset: 'medio' }, 'admin');
      }
    });

    it('riassunto in background superato da un altro: non sovrascrive', async () => {
      const c = await longConversation();
      await app.get(ContextSettingsService).save({ preset: 'piccolo' }, 'admin');
      try {
        let release!: () => void;
        const gate = new Promise<void>((r) => (release = r));
        replies = [text('bozza'), text('Ok.'), async () => (await gate, { content: 'Vecchio riassunto', toolCalls: [] })];
        expect((await send(c.id, 'continuiamo')).status).toBe(201);
        const repo = app.get(DataSource).getRepository(Conversation);
        await repo.update(c.id, { riassunto: 'Più recente', riassuntoFinoA: 7 });
        release();
        await new Promise((r) => setTimeout(r, 300));
        expect(await repo.findOneByOrFail({ id: c.id })).toMatchObject({ riassunto: 'Più recente', riassuntoFinoA: 7 });
      } finally {
        await app.get(ContextSettingsService).save({ preset: 'medio' }, 'admin');
      }
    });

    it('bruno sui messaggi di anna → 404; vecchia rotta /assistant/chat → 404; testo vuoto → 400', async () => {
      const c = await create();
      expect((await send(c.id, 'ciao', bruno)).status).toBe(404);
      expect((await anna('/assistant/chat', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'x' }] }) })).status).toBe(404);
      expect((await send(c.id, '')).status).toBe(400);
      expect((await send(c.id, 'x'.repeat(8001))).status).toBe(400);
    });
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
