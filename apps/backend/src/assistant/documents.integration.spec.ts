import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { CONTEXT_PRESETS, type ConversationDetail, type ConversationDocumentInfo, type JwtOperatorPayload, type RtfEdit } from '@attipa/shared-types';
import { createTempDatabase, migrateTestDatabase } from '../../vitest.global-setup.js';
import { ConversationsService } from './conversations.service.js';
import { DocumentsService } from './documents.service.js';

/**
 * docgen finto: un «RTF» è testo con un paragrafo per riga; le modifiche lavorano sulle righe.
 * Le righe che iniziano con «!» sono in sola lettura. Dati fittizi.
 */
function fakeDocgen(calls: { markdownToRtf: string[] }): Server {
  const lines = (b: Buffer) => b.toString('utf8').split('\n');
  const paragraphs = (ls: string[]) => ls.map((t, i) => ({ n: i + 1, testo: t, modificabile: !t.startsWith('!') }));
  const apply = (ls: string[], edits: RtfEdit[]): string[] => {
    const out = [...ls];
    for (const e of edits) {
      const max = e.op === 'inserisci_dopo' ? out.length : out.length;
      if (e.n < (e.op === 'inserisci_dopo' ? 0 : 1) || e.n > max) throw new Error(`paragrafo ${e.n} inesistente: il documento ne ha ${out.length}`);
      if (e.op !== 'inserisci_dopo' && out[e.n - 1]!.startsWith('!')) throw new Error(`il paragrafo ${e.n} non si può modificare`);
      if (e.op === 'sostituisci') out[e.n - 1] = e.testo ?? '';
      else if (e.op === 'inserisci_dopo') out.splice(e.n, 0, e.testo ?? '');
      else out.splice(e.n - 1, 1);
    }
    return out;
  };
  const read = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  };
  const form = async (req: IncomingMessage) =>
    new Request('http://x', { method: 'POST', headers: { 'content-type': req.headers['content-type']! }, body: await read(req) }).formData();
  const fileOf = async (f: FormData) => Buffer.from(await (f.get('file') as Blob).arrayBuffer());
  return createServer((req, res) => {
    void (async () => {
      const json = (body: unknown, status = 200) => {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(body));
      };
      if (req.url === '/rtf/paragrafi') return json({ paragrafi: paragraphs(lines(await fileOf(await form(req)))) });
      if (req.url === '/rtf/applica') {
        const f = await form(req);
        try {
          const out = apply(lines(await fileOf(f)), JSON.parse(f.get('modifiche') as string) as RtfEdit[]);
          return json({ rtf: Buffer.from(out.join('\n')).toString('base64'), paragrafi: paragraphs(out) });
        } catch (e) {
          return json({ detail: (e as Error).message }, 422);
        }
      }
      if (req.url === '/rtf/da-markdown') {
        const { markdown } = JSON.parse((await read(req)).toString()) as { markdown: string };
        calls.markdownToRtf.push(markdown);
        res.setHeader('Content-Type', 'application/rtf');
        return res.end(`{\\rtf1 ${markdown}}`);
      }
      if (req.url === '/markdown') {
        await read(req);
        return json({ markdown: 'Testo del PDF\n\nSecondo blocco', warnings: [] });
      }
      if (req.url === '/convert?target=rtf') {
        res.setHeader('Content-Type', 'application/rtf');
        return res.end(await fileOf(await form(req)));
      }
      json({ detail: 'non trovato' }, 404);
    })();
  });
}

describe.skipIf(!process.env.DATABASE_URL)('documenti delle conversazioni', () => {
  let db: Awaited<ReturnType<typeof createTempDatabase>>;
  let app: INestApplication;
  let docgen: Server;
  let base: string;
  const calls = { markdownToRtf: [] as string[] };
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    docgen = fakeDocgen(calls);
    await new Promise<void>((r) => docgen.listen(0, '127.0.0.1', r));
    db = await createTempDatabase(process.env.DATABASE_URL!, 'docs');
    await migrateTestDatabase(db.url);
    vi.stubEnv('DATABASE_URL', db.url);
    vi.stubEnv('LDAP_HOST', 'mock');
    vi.stubEnv('JWT_SECRET', 'x'.repeat(64));
    vi.stubEnv('TINN_GATEWAY_URL', 'http://127.0.0.1:9');
    vi.stubEnv('DOCGEN_URL', `http://127.0.0.1:${(docgen.address() as AddressInfo).port}`);
    const { AppModule } = await import('../app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    const jwt = app.get(JwtService);
    for (const username of ['anna', 'bruno']) {
      const p: JwtOperatorPayload = { sub: username, username, displayName: username, role: 'user', type: 'operator' };
      tokens[username] = jwt.sign(p);
    }
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await db?.drop();
    await new Promise((r) => docgen?.close(r));
    vi.unstubAllEnvs();
  }, 60000);

  const as = (user: string) => (path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, { ...init, headers: { Authorization: `Bearer ${tokens[user]}`, ...init.headers } });
  const anna = as('anna');
  const bruno = as('bruno');

  const conversation = async (azione = 'scrivere') => {
    const res = await anna('/assistant/conversazioni', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intervista: { azione, documenti: [{ tipo: 'determina' }] } }),
    });
    return ((await res.json()) as ConversationDetail).id;
  };
  const upload = (id: string, fields: Record<string, string>, file?: { name: string; data: string }, who = anna) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.append(k, v);
    if (file) f.append('file', new Blob([file.data]), file.name);
    return who(`/assistant/conversazioni/${id}/documenti`, { method: 'POST', body: f });
  };
  const MODELLO = { name: 'Modello determina.rtf', data: 'IL DIRIGENTE\nPremesso che\n!Intestazione fissa\nVisto il bilancio' };
  const toolset = async (id: string) => app.get(DocumentsService).tools(await app.get(ConversationsService).entity('anna', id));

  it('caricamento: RTF, PDF, DOCX, nessun file; formati e regole', async () => {
    const id = await conversation();
    const rtf = await upload(id, { tipo: 'determina', azione: 'scrivere' }, MODELLO);
    expect(rtf.status).toBe(201);
    const info = (await rtf.json()) as ConversationDocumentInfo;
    expect(info).toMatchObject({ numero: 1, formato: 'rtf', nomeFile: 'Modello determina.rtf', paragrafi: 4, modifiche: 0 });
    const pdf = (await (await upload(id, { tipo: 'capitolato', azione: 'scrivere' }, { name: 'cap.pdf', data: '%PDF' })).json()) as ConversationDocumentInfo;
    expect(pdf).toMatchObject({ numero: 2, formato: 'markdown', paragrafi: 2 });
    const docx = (await (await upload(id, { tipo: 'bando', azione: 'scrivere' }, { name: 'bando.docx', data: 'Art. 1\nArt. 2' })).json()) as ConversationDocumentInfo;
    expect(docx).toMatchObject({ numero: 3, formato: 'rtf', nomeFile: 'bando.docx', paragrafi: 2 });
    const empty = (await (await upload(id, { tipo: 'altro', tipoLibero: 'Avviso', azione: 'scrivere' })).json()) as ConversationDocumentInfo;
    expect(empty).toMatchObject({ numero: 4, formato: 'markdown', paragrafi: 0, tipoLibero: 'Avviso' });
    const txt = await upload(id, { tipo: 'determina', azione: 'scrivere' }, { name: 'a.txt', data: 'x' });
    expect(txt.status).toBe(400);
    expect(((await txt.json()) as { message: string }).message).toBe('formato non ammesso: RTF, DOCX o PDF');
    expect((await upload(id, { tipo: 'determina', azione: 'revisionare' })).status).toBe(400);
    expect((await upload(id, { tipo: 'contratto', azione: 'scrivere' })).status).toBe(400);
    expect((await upload(id, { tipo: 'determina', azione: 'scrivere' })).status).toBe(201);
    expect((await upload(id, { tipo: 'determina', azione: 'scrivere' })).status).toBe(409);
    // Numeri mai riusati: tolto il 5, il prossimo è il 6.
    expect((await anna(`/assistant/conversazioni/${id}/documenti/5`, { method: 'DELETE' })).status).toBe(200);
    const next = (await (await upload(id, { tipo: 'determina', azione: 'scrivere' })).json()) as ConversationDocumentInfo;
    expect(next.numero).toBe(6);
  });

  const chatId = async () => {
    const res = await anna('/assistant/conversazioni', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tipo: 'chat' }) });
    return ((await res.json()) as ConversationDetail).id;
  };

  it('chat: allegato sempre in sola lettura, anche se chiesto revisionare', async () => {
    const id = await chatId();
    const res = await upload(id, { tipo: 'altro', tipoLibero: 'Modello determina.rtf', azione: 'revisionare' }, MODELLO);
    expect(res.status).toBe(201);
    expect((await res.json()) as ConversationDocumentInfo).toMatchObject({ numero: 1, azione: 'parere' });
    const t = await toolset(id);
    expect(t.definitions.map((d) => d.name)).toEqual(['documento_elenco', 'documento_leggi', 'documento_cerca']);
    const out = await t.run('documento_sostituisci', { n: 1, testo: 'x' }, CONTEXT_PRESETS.piccolo);
    expect(JSON.parse(out.text)).toEqual({ error: 'documento in sola lettura (parere)' });
  });

  it('strumenti: leggi entro maxChars con «continua da», cerca su tutti i documenti', async () => {
    const id = await conversation();
    await upload(id, { tipo: 'determina', azione: 'scrivere' }, MODELLO);
    await upload(id, { tipo: 'capitolato', azione: 'scrivere' });
    const t = await toolset(id);
    expect(t.definitions.map((d) => d.name)).toEqual([
      'documento_elenco',
      'documento_leggi',
      'documento_cerca',
      'documento_sostituisci',
      'documento_inserisci_dopo',
      'documento_elimina',
    ]);
    const piccolo = CONTEXT_PRESETS.piccolo;
    const elenco = await t.run('documento_elenco', {}, piccolo);
    expect(elenco.text).toContain('1. Determina — scrivere — modello: Modello determina.rtf — 4 paragrafi — 0 modifiche');
    expect(elenco.text).toContain('2. Capitolato — scrivere — modello: nessuno — 0 paragrafi — 0 modifiche');
    // Bozza di 300 paragrafi: la lettura si ferma entro maxChars e dice da dove continuare.
    for (let i = 0; i < 300; i++) {
      const out = await t.run('documento_inserisci_dopo', { doc: 2, n: i, testo: `Art. ${i + 1} — clausola di prova con un testo abbastanza lungo` }, piccolo);
      expect(out.text).not.toContain('error');
    }
    const lettura = await t.run('documento_leggi', { doc: 2 }, piccolo);
    expect(lettura.text.length).toBeLessThanOrEqual(piccolo.maxChars + 200);
    const k = Number(/continua da §(\d+)/.exec(lettura.text)?.[1]);
    expect(k).toBeGreaterThan(1);
    expect(lettura.text).toContain(`§${k - 1} Art. ${k - 1} `);
    const seguito = await t.run('documento_leggi', { doc: 2, dal: k }, piccolo);
    expect(seguito.text).toContain(`§${k} Art. ${k} `);
    const ro = await t.run('documento_leggi', { doc: 1 }, piccolo);
    expect(ro.text).toContain('§3 [sola lettura] !Intestazione fissa');
    const cerca = await t.run('documento_cerca', { testo: 'PREMESSO' }, piccolo);
    expect(cerca.text).toContain('doc 1 §2');
    const accenti = await t.run('documento_cerca', { testo: 'clausola di prova' }, piccolo);
    expect(accenti.text.split('\n').filter((l) => l.startsWith('doc ')).length).toBe(20);
  });

  it('sostituisci registra prima/dopo; annulla ripristina; download dal registro', async () => {
    const id = await conversation();
    await upload(id, { tipo: 'determina', azione: 'scrivere' }, MODELLO);
    const t = await toolset(id);
    const out = await t.run('documento_sostituisci', { doc: 1, n: 2, testo: 'Premesso che il servizio scade' }, CONTEXT_PRESETS.medio);
    expect(out.change).toEqual({ documento: 1, op: 'sostituisci', n: 2, prima: 'Premesso che', dopo: 'Premesso che il servizio scade' });
    const ro = await t.run('documento_sostituisci', { doc: 1, n: 3, testo: 'x' }, CONTEXT_PRESETS.medio);
    expect(JSON.parse(ro.text)).toEqual({ error: 'il paragrafo 3 non si può modificare' });
    expect(ro.change).toBeUndefined();
    const dl = await anna(`/assistant/conversazioni/${id}/documenti/1/rtf`);
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-disposition')).toContain('determina-1.rtf');
    expect(await dl.text()).toBe('IL DIRIGENTE\nPremesso che il servizio scade\n!Intestazione fissa\nVisto il bilancio');
    const undo = await anna(`/assistant/conversazioni/${id}/documenti/1/annulla`, { method: 'POST' });
    expect(((await undo.json()) as ConversationDocumentInfo).modifiche).toBe(0);
    expect(await (await anna(`/assistant/conversazioni/${id}/documenti/1/rtf`)).text()).toBe(MODELLO.data);
    expect((await anna(`/assistant/conversazioni/${id}/documenti/1/annulla`, { method: 'POST' })).status).toBe(409);
  });

  it('bozza Markdown: download con markdownToRtf del testo corrente', async () => {
    const id = await conversation();
    await upload(id, { tipo: 'determina', azione: 'scrivere' });
    const t = await toolset(id);
    await t.run('documento_inserisci_dopo', { doc: 1, n: 0, testo: 'IL DIRIGENTE' }, CONTEXT_PRESETS.medio);
    await t.run('documento_inserisci_dopo', { doc: 1, n: 1, testo: 'DETERMINA' }, CONTEXT_PRESETS.medio);
    const dl = await anna(`/assistant/conversazioni/${id}/documenti/1/rtf`);
    expect(dl.headers.get('content-disposition')).toContain('determina-1.rtf');
    expect(calls.markdownToRtf.at(-1)).toBe('IL DIRIGENTE\n\nDETERMINA');
  });

  it('revisione: modifiche solo dopo approva; approva solo in revisione; parere in sola lettura', async () => {
    const id = await conversation('revisionare');
    await upload(id, { tipo: 'determina', azione: 'revisionare' }, MODELLO);
    await upload(id, { tipo: 'delibera', azione: 'parere' }, MODELLO);
    await upload(id, { tipo: 'bando', azione: 'scrivere' });
    let t = await toolset(id);
    const blocked = await t.run('documento_sostituisci', { doc: 1, n: 1, testo: 'IL RESPONSABILE' }, CONTEXT_PRESETS.medio);
    expect(JSON.parse(blocked.text)).toEqual({ error: "correzioni non ancora approvate dall'operatore: elenca le osservazioni" });
    expect((await (await anna(`/assistant/conversazioni/${id}`)).json() as ConversationDetail).documenti[0]!.modifiche).toBe(0);
    const ok = await anna(`/assistant/conversazioni/${id}/documenti/1/approva`, { method: 'POST' });
    expect(((await ok.json()) as ConversationDocumentInfo).revisioneApprovata).toBe(true);
    t = await toolset(id);
    expect((await t.run('documento_sostituisci', { doc: 1, n: 1, testo: 'IL RESPONSABILE' }, CONTEXT_PRESETS.medio)).change?.dopo).toBe('IL RESPONSABILE');
    expect((await anna(`/assistant/conversazioni/${id}/documenti/3/approva`, { method: 'POST' })).status).toBe(409);
    const parere = await t.run('documento_elimina', { doc: 2, n: 1 }, CONTEXT_PRESETS.medio);
    expect(JSON.parse(parere.text)).toEqual({ error: 'documento in sola lettura (parere)' });
    // Sostituire il file azzera registro e approvazione.
    const f = new FormData();
    f.append('file', new Blob(['NUOVO\nTESTO']), 'v2.rtf');
    const rep = (await (await anna(`/assistant/conversazioni/${id}/documenti/1`, { method: 'PUT', body: f })).json()) as ConversationDocumentInfo;
    expect(rep).toMatchObject({ modifiche: 0, revisioneApprovata: false, nomeFile: 'v2.rtf', paragrafi: 2 });
  });

  it("annulla, sostituisci e togli rifiutati mentre l'assistente risponde", async () => {
    const id = await conversation();
    await upload(id, { tipo: 'determina', azione: 'revisionare' }, MODELLO);
    const ds = app.get(DataSource);
    await ds.query('UPDATE conversations SET in_corso_dal = now() WHERE id = $1', [id]);
    const f = new FormData();
    f.append('file', new Blob(['NUOVO']), 'v2.rtf');
    const busy = [
      await anna(`/assistant/conversazioni/${id}/documenti/1`, { method: 'PUT', body: f }),
      await anna(`/assistant/conversazioni/${id}/documenti/1/annulla`, { method: 'POST' }),
      await anna(`/assistant/conversazioni/${id}/documenti/1`, { method: 'DELETE' }),
    ];
    expect(busy.map((r) => r.status)).toEqual([409, 409, 409]);
    // Risposta appesa da più di 15 minuti (processo caduto): non blocca più.
    await ds.query(`UPDATE conversations SET in_corso_dal = now() - interval '16 minutes' WHERE id = $1`, [id]);
    expect((await anna(`/assistant/conversazioni/${id}/documenti/1`, { method: 'DELETE' })).status).toBeLessThan(300);
  });

  it('bruno su ogni rotta dei documenti di anna → 404', async () => {
    const id = await conversation();
    await upload(id, { tipo: 'determina', azione: 'revisionare' }, MODELLO);
    const f = new FormData();
    f.append('file', new Blob(['x']), 'x.rtf');
    const base = `/assistant/conversazioni/${id}`;
    expect((await upload(id, { tipo: 'determina', azione: 'scrivere' }, MODELLO, bruno)).status).toBe(404);
    expect((await bruno(`${base}/documenti/1`, { method: 'PUT', body: f })).status).toBe(404);
    expect((await bruno(`${base}/documenti/1/annulla`, { method: 'POST' })).status).toBe(404);
    expect((await bruno(`${base}/documenti/1/approva`, { method: 'POST' })).status).toBe(404);
    expect((await bruno(`${base}/documenti/1/rtf`)).status).toBe(404);
    expect((await bruno(`${base}/messaggi/00000000-0000-4000-8000-000000000000/rtf`)).status).toBe(404);
    expect((await bruno(`${base}/documenti/1`, { method: 'DELETE' })).status).toBe(404);
    expect((await anna(`${base}/documenti/9/rtf`)).status).toBe(404);
    expect((await anna(`${base}/documenti/1/rtf`)).status).toBe(200);
  });
});
