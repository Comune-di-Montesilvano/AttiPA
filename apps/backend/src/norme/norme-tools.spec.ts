import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import type { NormaArticle, NormaSearchHit } from '@attipa/shared-types';
import type { NormeService } from './norme.service.js';
import { NORME_TOOLS, PASSAGE_CHARS } from './norme-tools.js';
import { NormeToolsService } from './norme-tools.service.js';
import { MAX_CHARS_TO_MODEL } from '../tools/tinn-tools.js';

const hit = (over: Partial<NormaSearchHit> = {}): NormaSearchHit => ({
  documentId: 'd1',
  title: 'Codice dei contratti pubblici',
  reference: 'D.Lgs. 31/03/2023, n. 36',
  kind: 'legge',
  source: 'normattiva',
  versionId: 'v1',
  validFrom: '2026-11-28',
  heading: 'Libro I › Art. 1 – Principio del risultato',
  article: '1',
  text: '1. Le stazioni appaltanti perseguono il risultato.',
  score: 0.03,
  matchedBy: ['parole', 'significato'],
  ...over,
});

const article: NormaArticle = {
  documentId: 'r1',
  title: 'Regolamento incentivi funzioni tecniche',
  reference: 'DGC n. 291 del 07/11/2025',
  kind: 'regolamento',
  source: 'upload',
  validFrom: '2025-11-07',
  article: '4',
  heading: 'Art. 4 – Fondo',
  text: '1. Il fondo è costituito…',
};

const result = (hits: unknown[]) => ({ hits, excluded: { allegato: 0, transitorie: 0 }, alsoIn: [] });

function tools(over: Partial<Record<'search' | 'article', unknown>> = {}) {
  const norme = {
    search: vi.fn().mockResolvedValue(result([hit()])),
    article: vi.fn().mockResolvedValue(article),
    ...over,
  } as unknown as NormeService & { search: ReturnType<typeof vi.fn>; article: ReturnType<typeof vi.fn> };
  return { svc: new NormeToolsService(norme), norme };
}

describe('strumenti norme', () => {
  it('definizioni: norme_cerca e norme_articolo con i parametri obbligatori', () => {
    expect(NORME_TOOLS.map((t) => t.name)).toEqual(['norme_cerca', 'norme_articolo']);
    expect(NORME_TOOLS[0]!.parameters.required).toEqual(['domanda']);
    expect(NORME_TOOLS[1]!.parameters.required).toEqual(['documento', 'articolo']);
  });

  it('norme_cerca: data italiana convertita, 8 risultati, campi per il modello, avviso Normattiva', async () => {
    const { svc, norme } = tools();
    const out = await svc.run('norme_cerca', { domanda: 'principio del risultato', data: '01/03/2025', tipo: 'legge' });
    expect(norme.search).toHaveBeenCalledWith('principio del risultato', { date: '2025-03-01', kind: 'legge', limit: 8 });
    const body = JSON.parse(out.text);
    expect(body.risultati[0]).toEqual({
      id: 'd1',
      documento: 'Codice dei contratti pubblici',
      estremi: 'D.Lgs. 31/03/2023, n. 36',
      tipo: 'legge',
      articolo: '1',
      rubrica: 'Libro I › Art. 1 – Principio del risultato',
      vigente_dal: '2026-11-28',
      corrispondenza: 'parole e significato',
      testo: '1. Le stazioni appaltanti perseguono il risultato.',
    });
    expect(body.avviso).toContain('Gazzetta Ufficiale');
    expect(body.avviso).toContain('CC BY 4.0');
    expect(out.step).toEqual({ tool: 'norme_cerca', params: { domanda: 'principio del risultato', data: '2025-03-01', tipo: 'legge' }, rows: 1 });
  });

  it('norme_cerca: passaggio trovato solo per significato segnalato; testo lungo tagliato; niente avviso senza leggi', async () => {
    const { svc } = tools({ search: vi.fn().mockResolvedValue(result([hit({ source: 'upload', kind: 'regolamento', matchedBy: ['significato'], text: 'x'.repeat(3000) })])) });
    const body = JSON.parse((await svc.run('norme_cerca', { domanda: 'compensi tecnici' })).text);
    expect(body.risultati[0].corrispondenza).toMatch(/solo significato/);
    expect(body.risultati[0].testo.length).toBeLessThanOrEqual(PASSAGE_CHARS + 1);
    expect(body.risultati[0].testo.endsWith('…')).toBe(true);
    expect(body.nota).toContain('norme_articolo');
    expect(body.avviso).toBeUndefined();
  });

  it('norme_cerca: nessun risultato → nota; risultato entro il limite del modello', async () => {
    const empty = tools({ search: vi.fn().mockResolvedValue(result([])) });
    expect(JSON.parse((await empty.svc.run('norme_cerca', { domanda: 'tributi' })).text)).toMatchObject({ risultati: [], nota: expect.stringContaining('Nessun') });
    const many = tools({ search: vi.fn().mockResolvedValue(result(Array.from({ length: 8 }, () => hit({ text: 'y'.repeat(2000) })))) });
    expect((await many.svc.run('norme_cerca', { domanda: 'tutto' })).text.length).toBeLessThanOrEqual(MAX_CHARS_TO_MODEL);
  });

  it('norme_cerca: tipo «piano» (PIAO, DUP) accettato', async () => {
    const { svc, norme } = tools();
    const out = await svc.run('norme_cerca', { domanda: 'obiettivi di performance', tipo: 'piano' });
    expect(out.step.error).toBeUndefined();
    expect(norme.search).toHaveBeenCalledWith('obiettivi di performance', { kind: 'piano', limit: 8 });
    expect(NORME_TOOLS[0]!.parameters.properties.tipo!.enum).toEqual(['legge', 'regolamento', 'piano']);
  });

  it('argomenti sbagliati → errore per il modello, servizio non chiamato', async () => {
    const { svc, norme } = tools();
    for (const [name, args, msg] of [
      ['norme_cerca', {}, 'domanda'],
      ['norme_cerca', { domanda: 'x' }, 'domanda'],
      ['norme_cerca', { domanda: 'appalti', data: 'ieri' }, 'data'],
      ['norme_cerca', { domanda: 'appalti', tipo: 'circolare' }, 'tipo'],
      ['norme_articolo', { documento: 'd.lgs. 36/2023' }, 'articolo'],
      ['norme_articolo', { articolo: '1' }, 'documento'],
      ['norme_inventato', {}, 'inesistente'],
    ] as const) {
      const out = await svc.run(name, args);
      expect(JSON.parse(out.text).error, name + JSON.stringify(args)).toContain(msg);
      expect(out.step.error).toBeTruthy();
    }
    expect(norme.search).not.toHaveBeenCalled();
    expect(norme.article).not.toHaveBeenCalled();
  });

  it('norme_articolo: testo completo; numero passato come numero; errore del servizio come testo', async () => {
    const { svc, norme } = tools();
    const out = await svc.run('norme_articolo', { documento: 'regolamento incentivi', articolo: 4, data: '2026-01-15' });
    expect(norme.article).toHaveBeenCalledWith('regolamento incentivi', '4', '2026-01-15');
    expect(JSON.parse(out.text)).toEqual({
      id: 'r1',
      documento: 'Regolamento incentivi funzioni tecniche',
      estremi: 'DGC n. 291 del 07/11/2025',
      tipo: 'regolamento',
      articolo: '4',
      rubrica: 'Art. 4 – Fondo',
      vigente_dal: '2025-11-07',
      testo: '1. Il fondo è costituito…',
    });
    expect(out.step.rows).toBe(1);

    const missing = tools({ article: vi.fn().mockRejectedValue(new NotFoundException('«regolamento» corrisponde a più documenti: A; B')) });
    const err = await missing.svc.run('norme_articolo', { documento: 'regolamento', articolo: '1' });
    expect(JSON.parse(err.text)).toEqual({ error: '«regolamento» corrisponde a più documenti: A; B' });
  });

  it('limite sul JSON: titoli lunghi e testi pieni di a capo e virgolette', async () => {
    const heavy = hit({ title: 'T'.repeat(800), heading: 'H'.repeat(300), matchedBy: ['significato'], text: '"a"\n'.repeat(500) });
    const { svc } = tools({ search: vi.fn().mockResolvedValue(result(Array.from({ length: 8 }, () => heavy))) });
    const out = await svc.run('norme_cerca', { domanda: 'tutto' });
    expect(out.text.length).toBeLessThanOrEqual(MAX_CHARS_TO_MODEL);
    expect(JSON.parse(out.text).risultati.length).toBeGreaterThan(0);
    const art = tools({ article: vi.fn().mockResolvedValue({ ...article, title: 'T'.repeat(800), text: '"b"\n'.repeat(4000) }) });
    const a = await art.svc.run('norme_articolo', { documento: 'x', articolo: '1' });
    expect(a.text.length).toBeLessThanOrEqual(MAX_CHARS_TO_MODEL);
    expect(JSON.parse(a.text).nota).toMatch(/tagliato/);
  });

  it('norme_cerca con data anteriore ai testi caricati: nota invece di un elenco vuoto muto', async () => {
    const search = vi.fn().mockResolvedValueOnce(result([])).mockResolvedValueOnce(result([hit()]));
    const { svc } = tools({ search });
    const body = JSON.parse((await svc.run('norme_cerca', { domanda: 'risultato', data: '01/03/2025' })).text);
    expect(body.risultati).toEqual([]);
    expect(body.nota).toMatch(/vigente dal 2026-11-28/);
    expect(search).toHaveBeenLastCalledWith('risultato', { limit: 1 });
  });

  it('norme_articolo: nota del servizio riportata (numerazione ripetuta)', async () => {
    const { svc } = tools({ article: vi.fn().mockResolvedValue({ ...article, note: 'Altri articoli 1: Parte II' }) });
    expect(JSON.parse((await svc.run('norme_articolo', { documento: 'x', articolo: '1' })).text).nota).toContain('Parte II');
  });

  it('norme_articolo: articolo lunghissimo tagliato entro il limite, con nota', async () => {
    const { svc } = tools({ article: vi.fn().mockResolvedValue({ ...article, source: 'normattiva', kind: 'legge', text: 'z'.repeat(40_000) }) });
    const out = await svc.run('norme_articolo', { documento: 'x', articolo: '1' });
    expect(out.text.length).toBeLessThanOrEqual(MAX_CHARS_TO_MODEL);
    const body = JSON.parse(out.text);
    expect(body.nota).toMatch(/tagliato/);
    expect(body.avviso).toContain('Gazzetta Ufficiale');
  });
});
