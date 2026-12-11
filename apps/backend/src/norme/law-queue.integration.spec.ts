import 'reflect-metadata';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { createTempDatabase, migrateTestDatabase } from '../../vitest.global-setup.js';
import { ENTITIES } from '../database/schema.list.js';
import type { LawImport } from '../entities/law-import.entity.js';
import { LawQueueService } from './law-queue.service.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!process.env.DATABASE_URL)('coda verso Normattiva', () => {
  let db: Awaited<ReturnType<typeof createTempDatabase>>;
  let ds: DataSource;
  let queue: LawQueueService;
  const ran: string[] = [];

  const fresh = () => {
    queue?.stop();
    queue = new LawQueueService(ds);
    queue.pollMs = 20;
    queue.retryDelaysS = [0, 0];
    queue.assistantGraceMs = 0;
  };

  beforeAll(async () => {
    db = await createTempDatabase(process.env.DATABASE_URL!, 'coda');
    await migrateTestDatabase(db.url);
    ds = await new DataSource({ type: 'postgres', url: db.url, entities: ENTITIES }).initialize();
  }, 60000);

  afterAll(async () => {
    queue?.stop();
    await sleep(50);
    await ds?.destroy();
    await db?.drop();
  });

  beforeEach(async () => {
    await ds.query('DELETE FROM law_imports');
    ran.length = 0;
    fresh();
    queue.register('scarica', (job: LawImport) => {
      ran.push(job.chiave);
      return Promise.resolve({ ok: job.chiave });
    });
  });

  it('priorità: assistente prima del catalogo anche se accodato dopo', async () => {
    await queue.enqueue({ azione: 'scarica', chiave: 'cat-1', origine: 'catalogo' });
    await queue.enqueue({ azione: 'scarica', chiave: 'agg-1', origine: 'aggiornamento' });
    const id = await queue.enqueue({ azione: 'scarica', chiave: 'ass-1', origine: 'assistente' });
    queue.start();
    const r = await queue.wait(id, 3000);
    expect(r.stato).toBe('fatto');
    expect(r.esito).toEqual({ ok: 'ass-1' });
    await queue.drain(3000);
    expect(ran).toEqual(['ass-1', 'agg-1', 'cat-1']);
  });

  it('accodamenti contemporanei → una riga; priorità alzata', async () => {
    const ids = await Promise.all([
      ...Array.from({ length: 4 }, () => queue.enqueue({ azione: 'scarica', chiave: 'stessa', origine: 'catalogo' })),
      queue.enqueue({ azione: 'scarica', chiave: 'stessa', origine: 'admin' }),
    ]);
    expect(new Set(ids).size).toBe(1);
    const rows = (await ds.query(`SELECT priorita, origine FROM law_imports`)) as { priorita: number; origine: string }[];
    expect(rows).toEqual([{ priorita: 1, origine: 'admin' }]);
  });

  it('dopo un lavoro finito lo stesso si può accodare di nuovo', async () => {
    const a = await queue.enqueue({ azione: 'scarica', chiave: 'x', origine: 'admin' });
    queue.start();
    await queue.wait(a, 3000);
    const b = await queue.enqueue({ azione: 'scarica', chiave: 'x', origine: 'admin' });
    expect(b).not.toBe(a);
  });

  it("dopo un lavoro dell'assistente il seguito (scarica) passa prima del catalogo", async () => {
    queue.assistantGraceMs = 400;
    queue.register('risolvi', () => Promise.resolve({ candidati: [] }));
    await queue.enqueue({ azione: 'scarica', chiave: 'cat-1', origine: 'catalogo' });
    const r = await queue.enqueue({ azione: 'risolvi', chiave: 'l:2006:152', origine: 'assistente' });
    queue.start();
    expect((await queue.wait(r, 3000)).stato).toBe('fatto');
    await queue.enqueue({ azione: 'scarica', chiave: 'ass-2', origine: 'assistente' });
    await queue.drain(3000);
    expect(ran).toEqual(['ass-2', 'cat-1']);
  });

  it('errore temporaneo: nuovo tentativo solo dopo l\'attesa', async () => {
    queue.retryDelaysS = [3600, 3600];
    let calls = 0;
    queue.register('stato', () => {
      calls++;
      return Promise.reject(new ServiceUnavailableException('normattiva-gateway non raggiungibile'));
    });
    const id = await queue.enqueue({ azione: 'stato', chiave: 'giu-breve', origine: 'aggiornamento' });
    queue.start();
    await sleep(300);
    expect(calls).toBe(1);
    expect((await queue.status(id)).stato).toBe('in_coda');
  });

  it('consumatore fermato durante il claim: il lavoro resta in coda, non eseguito', async () => {
    const id = await queue.enqueue({ azione: 'scarica', chiave: 'ferma', origine: 'catalogo' });
    queue.start();
    queue.stop();
    await sleep(200);
    expect(ran).toEqual([]);
    expect((await queue.status(id)).stato).toBe('in_coda');
  });

  it('errore dopo 3 tentativi, la coda prosegue', async () => {
    let calls = 0;
    queue.register('stato', () => {
      calls++;
      return Promise.reject(new ServiceUnavailableException('normattiva-gateway non raggiungibile'));
    });
    const bad = await queue.enqueue({ azione: 'stato', chiave: 'giu', origine: 'aggiornamento' });
    const good = await queue.enqueue({ azione: 'scarica', chiave: 'dopo', origine: 'catalogo' });
    queue.start();
    const r = await queue.wait(bad, 3000);
    expect(r.stato).toBe('errore');
    expect(r.errore).toContain('non raggiungibile');
    expect(calls).toBe(3);
    expect((await queue.wait(good, 3000)).stato).toBe('fatto');
    expect(await queue.summary()).toEqual({ in_coda: 0, in_corso: 0, errore: 1 });
  });

  it('4xx del gateway → errore al primo tentativo', async () => {
    let calls = 0;
    queue.register('stato', () => {
      calls++;
      return Promise.reject(new NotFoundException('atto non trovato su Normattiva'));
    });
    const id = await queue.enqueue({ azione: 'stato', chiave: 'nf', origine: 'admin' });
    queue.start();
    expect((await queue.wait(id, 3000)).stato).toBe('errore');
    expect(calls).toBe(1);
  });

  it('lavoro in_corso scaduto torna in coda', async () => {
    const id = await queue.enqueue({ azione: 'scarica', chiave: 'orfano', origine: 'catalogo' });
    await ds.query(`UPDATE law_imports SET stato = 'in_corso', iniziato = now() - interval '11 minutes', tentativi = 1 WHERE id = $1`, [id]);
    const recent = await queue.enqueue({ azione: 'scarica', chiave: 'vivo', origine: 'catalogo' });
    await ds.query(`UPDATE law_imports SET stato = 'in_corso', iniziato = now() WHERE id = $1`, [recent]);
    queue.start();
    expect((await queue.wait(id, 3000)).stato).toBe('fatto');
    expect(ran).toEqual(['orfano']);
  });

  it('lavoro interrotto a ogni tentativo: errore dopo MAX_ATTEMPTS, non ritentato', async () => {
    const id = await queue.enqueue({ azione: 'scarica', chiave: 'crash', origine: 'catalogo' });
    await ds.query(`UPDATE law_imports SET stato = 'in_corso', iniziato = now() - interval '11 minutes', tentativi = 3 WHERE id = $1`, [id]);
    queue.start();
    await sleep(200);
    const s = await queue.status(id);
    expect(s.stato).toBe('errore');
    expect(s.errore).toContain('interrotto');
    expect(ran).toEqual([]);
  });

  it('spegnimento durante un lavoro: torna in coda senza contare il tentativo', async () => {
    let release!: () => void;
    queue.register('scarica', () => new Promise((r) => (release = () => r({ ok: 1 }))));
    const id = await queue.enqueue({ azione: 'scarica', chiave: 'lungo', origine: 'catalogo' });
    queue.start();
    for (let i = 0; i < 50 && (await queue.status(id)).stato !== 'in_corso'; i++) await sleep(20);
    await queue.onApplicationShutdown();
    const [row] = (await ds.query(`SELECT stato, tentativi FROM law_imports WHERE id = $1`, [id])) as { stato: string; tentativi: number }[];
    expect(row).toEqual({ stato: 'in_coda', tentativi: 0 });
    release();
    await sleep(50);
    expect((await queue.status(id)).stato).toBe('in_coda');
  });

  it('spegnimento con il lavoro appena preso (claim scritto, risposta non ancora arrivata): torna in coda prima della fine', async () => {
    queue.register('scarica', () => new Promise(() => undefined));
    const id = await queue.enqueue({ azione: 'scarica', chiave: 'appena-preso', origine: 'catalogo' });
    const real = ds.query.bind(ds);
    const spy = vi.spyOn(ds, 'query').mockImplementation(async (sql: string, params?: Parameters<DataSource['query']>[1]) => {
      const out = (await real(sql, params)) as unknown;
      // Il claim è già nel DB, il servizio lo riceve dopo.
      if (sql.includes("SET stato = 'in_corso'")) await sleep(300);
      return out;
    });
    try {
      queue.start();
      for (let i = 0; i < 50 && (await queue.status(id)).stato !== 'in_corso'; i++) await sleep(20);
      expect((await queue.status(id)).stato).toBe('in_corso');
      await queue.onApplicationShutdown();
      const [row] = (await real(`SELECT stato, tentativi FROM law_imports WHERE id = $1`, [id])) as { stato: string; tentativi: number }[];
      expect(row).toEqual({ stato: 'in_coda', tentativi: 0 });
    } finally {
      spy.mockRestore();
    }
  });

  it('lavoro ripreso da un altro consumatore: l\'esito del primo non lo sovrascrive', async () => {
    let release!: () => void;
    queue.register('scarica', () => new Promise((r) => (release = () => r({ ok: 'primo' }))));
    const id = await queue.enqueue({ azione: 'scarica', chiave: 'conteso', origine: 'catalogo' });
    queue.start();
    for (let i = 0; i < 50 && (await queue.status(id)).stato !== 'in_corso'; i++) await sleep(20);
    await ds.query(`UPDATE law_imports SET esecutore = gen_random_uuid(), iniziato = now() WHERE id = $1`, [id]);
    release();
    await sleep(100);
    const s = await queue.status(id);
    expect(s.stato).toBe('in_corso');
    expect(s.esito).toBeNull();
  });

  it('wait restituisce la posizione entro il tempo dato', async () => {
    let release!: () => void;
    queue.register('risolvi', () => new Promise((r) => (release = () => r({})))); // occupa il consumatore
    await queue.enqueue({ azione: 'risolvi', chiave: 'blocca', origine: 'assistente' });
    queue.start();
    await sleep(100);
    await queue.enqueue({ azione: 'scarica', chiave: 'prima', origine: 'admin' });
    const id = await queue.enqueue({ azione: 'scarica', chiave: 'seconda', origine: 'admin' });
    const t0 = Date.now();
    const r = await queue.wait(id, 200);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r).toMatchObject({ stato: 'in_coda', posizione: 2 });
    release();
    expect((await queue.wait(id, 3000)).stato).toBe('fatto');
  });

  it('retryErrors rimette in coda gli errori', async () => {
    let fail = true;
    queue.register('stato', () => (fail ? Promise.reject(new NotFoundException('no')) : Promise.resolve({ ok: true })));
    const id = await queue.enqueue({ azione: 'stato', chiave: 'r', origine: 'admin' });
    queue.start();
    expect((await queue.wait(id, 3000)).stato).toBe('errore');
    fail = false;
    expect(await queue.retryErrors()).toBe(1);
    expect((await queue.wait(id, 3000)).stato).toBe('fatto');
  });

  it('azione senza gestore → errore, non blocca la coda', async () => {
    const id = await queue.enqueue({ azione: 'aggiornati', chiave: 'a', origine: 'aggiornamento' });
    queue.start();
    const r = await queue.wait(id, 3000);
    expect(r.stato).toBe('errore');
  });
});
