import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { CONTEXT_PRESETS, DEFAULT_CONTEXT_PROFILE, type NormaArticle, type NormaSearchHit, type NormaSearchResult } from '@attipa/shared-types';
import type { NormeService } from './norme.service.js';
import { NORME_TOOLS } from './norme-tools.js';
import { NormeToolsService } from './norme-tools.service.js';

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
  scope: 'corpo',
  annex: null,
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
  annex: null,
  heading: 'Art. 4 – Fondo',
  text: '1. Il fondo è costituito…',
};

const result = (hits: NormaSearchHit[], over: Partial<NormaSearchResult> = {}): NormaSearchResult => ({
  hits,
  excluded: { allegato: 0, transitorie: 0 },
  alsoIn: [],
  ...over,
});

type Fn = ReturnType<typeof vi.fn>;

function tools(over: Partial<Record<'search' | 'article' | 'resolveDocument' | 'outlineOf' | 'listDocuments', unknown>> = {}) {
  const norme = {
    search: vi.fn().mockResolvedValue(result([hit()])),
    article: vi.fn().mockResolvedValue(article),
    resolveDocument: vi.fn(async (q: string) => ({ id: `id-${q}`, title: q })),
    outlineOf: vi.fn(),
    listDocuments: vi.fn(),
    ...over,
  } as unknown as NormeService & Record<'search' | 'article' | 'resolveDocument' | 'outlineOf' | 'listDocuments', Fn>;
  return { svc: new NormeToolsService(norme), norme };
}

const medio = DEFAULT_CONTEXT_PROFILE;
const commi = (n: number, size: number) => Array.from({ length: n }, (_, i) => `${i + 1}. ${'testo del comma '.repeat(size / 16)}fine ${i + 1}.`).join('\n\n');

describe('strumenti norme', () => {
  it('definizioni: cerca, articolo, indice, elenco con i parametri obbligatori', () => {
    expect(NORME_TOOLS.map((t) => t.name)).toEqual(['norme_cerca', 'norme_articolo', 'norme_indice', 'norme_elenco']);
    expect(NORME_TOOLS[0]!.parameters.required).toEqual(['domanda']);
    expect(NORME_TOOLS[1]!.parameters.required).toEqual(['documento', 'articolo']);
    expect(NORME_TOOLS[2]!.parameters.required).toEqual(['documento']);
    expect(NORME_TOOLS[0]!.parameters.properties.tipo!.enum).toEqual(['legge', 'regolamento', 'piano']);
  });

  it('norme_cerca: parametri dal profilo, estratto con comma, avviso Normattiva', async () => {
    const { svc, norme } = tools();
    const out = await svc.run('norme_cerca', { domanda: 'principio del risultato', data: '01/03/2025', tipo: 'legge' }, medio);
    expect(norme.search).toHaveBeenCalledWith('principio del risultato', {
      date: '2025-03-01',
      kind: 'legge',
      limit: 5,
      perDocument: 2,
      meaningOnly: 2,
      scopes: ['corpo'],
    });
    const body = JSON.parse(out.text);
    expect(body.risultati[0]).toEqual({
      id: 'd1',
      documento: 'Codice dei contratti pubblici',
      estremi: 'D.Lgs. 31/03/2023, n. 36',
      tipo: 'legge',
      articolo: '1',
      comma: '1',
      rubrica: 'Libro I › Art. 1 – Principio del risultato',
      corrispondenza: 'parole e significato',
      estratto: '1. Le stazioni appaltanti perseguono il risultato.',
    });
    expect(body.avviso).toContain('CC BY 4.0');
    expect(body.nota).toContain('norme_articolo');
    expect(out.step).toEqual({ tool: 'norme_cerca', params: { domanda: 'principio del risultato', data: '2025-03-01', tipo: 'legge' }, rows: 1 });
  });

  it('norme_cerca: profilo piccolo e grande rispettati', async () => {
    const many = (n: number) => result(Array.from({ length: n }, (_, i) => hit({ documentId: `d${i}`, text: commi(6, 400) })));
    const small = tools({ search: vi.fn().mockResolvedValue(many(4)) });
    const s = await small.svc.run('norme_cerca', { domanda: 'testo comma' }, CONTEXT_PRESETS.piccolo);
    expect(small.norme.search.mock.calls[0]![1]).toMatchObject({ limit: 4, perDocument: 2, meaningOnly: 1 });
    expect(s.text.length).toBeLessThanOrEqual(4000);
    for (const r of JSON.parse(s.text).risultati as { estratto: string }[]) expect(r.estratto.length).toBeLessThanOrEqual(500);
    const big = tools({ search: vi.fn().mockResolvedValue(many(8)) });
    const b = await big.svc.run('norme_cerca', { domanda: 'testo comma' }, CONTEXT_PRESETS.grande);
    expect(b.text.length).toBeLessThanOrEqual(15000);
    expect(JSON.parse(b.text).risultati).toHaveLength(8);
  });

  it('norme_cerca: allegato indicato, «trovato anche in» ed esclusi nella nota', async () => {
    const { svc } = tools({
      search: vi.fn().mockResolvedValue(
        result([hit({ scope: 'allegato', annex: 'II.14' })], {
          excluded: { allegato: 0, transitorie: 3 },
          alsoIn: [{ documentId: 'cc', title: 'Codice civile', reference: 'R.D. 262/1942', count: 4 }],
        }),
      ),
    });
    const body = JSON.parse((await svc.run('norme_cerca', { domanda: 'direttore', includi: ['allegati'] }, medio)).text);
    expect(body.risultati[0].allegato).toBe('II.14');
    expect(body.nota).toMatch(/trovato anche in: Codice civile \(R\.D\. 262\/1942\): 4/);
    expect(body.nota).toMatch(/3 passaggi pertinenti nelle norme transitorie/);
    expect(body.nota).toContain('includi');
  });

  it('norme_cerca: includi e leggi passati alla ricerca', async () => {
    const { svc, norme } = tools();
    await svc.run('norme_cerca', { domanda: 'direttore', includi: ['allegati', 'transitorie'], leggi: ['d.lgs. 36/2023'] }, medio);
    expect(norme.resolveDocument).toHaveBeenCalledWith('d.lgs. 36/2023', expect.any(String));
    expect(norme.search.mock.calls[0]![1]).toMatchObject({ scopes: ['corpo', 'allegato', 'transitorie'], documents: ['id-d.lgs. 36/2023'] });
  });

  it('norme_cerca: solo significato segnalato; niente avviso senza leggi; nessun risultato → nota', async () => {
    const { svc } = tools({ search: vi.fn().mockResolvedValue(result([hit({ source: 'upload', kind: 'regolamento', matchedBy: ['significato'] })])) });
    const body = JSON.parse((await svc.run('norme_cerca', { domanda: 'compensi tecnici' }, medio)).text);
    expect(body.risultati[0].corrispondenza).toMatch(/solo significato/);
    expect(body.avviso).toBeUndefined();
    const empty = tools({ search: vi.fn().mockResolvedValue(result([])) });
    expect(JSON.parse((await empty.svc.run('norme_cerca', { domanda: 'tributi' }, medio)).text)).toMatchObject({ risultati: [], nota: expect.stringContaining('Nessun') });
  });

  it('norme_cerca con data anteriore ai testi caricati: nota invece di un elenco vuoto muto', async () => {
    const search = vi.fn().mockResolvedValueOnce(result([])).mockResolvedValueOnce(result([hit()]));
    const { svc } = tools({ search });
    const body = JSON.parse((await svc.run('norme_cerca', { domanda: 'risultato', data: '01/03/2025' }, medio)).text);
    expect(body.risultati).toEqual([]);
    expect(body.nota).toMatch(/vigente dal 2026-11-28/);
    expect(search.mock.calls[1]![1]).toMatchObject({ limit: 1 });
  });

  it('limite sul JSON: titoli lunghi e testi pieni di a capo e virgolette', async () => {
    const heavy = hit({ title: 'T'.repeat(800), heading: 'H'.repeat(300), matchedBy: ['significato'], text: '"a"\n'.repeat(500) });
    const { svc } = tools({ search: vi.fn().mockResolvedValue(result(Array.from({ length: 5 }, () => heavy))) });
    const out = await svc.run('norme_cerca', { domanda: 'tutto' }, CONTEXT_PRESETS.piccolo);
    expect(out.text.length).toBeLessThanOrEqual(4000);
    expect(JSON.parse(out.text).risultati.length).toBeGreaterThan(0);
  });

  it('argomenti sbagliati → errore per il modello, servizio non chiamato', async () => {
    const { svc, norme } = tools();
    for (const [name, args, msg] of [
      ['norme_cerca', {}, 'domanda'],
      ['norme_cerca', { domanda: 'x' }, 'domanda'],
      ['norme_cerca', { domanda: 'appalti', data: 'ieri' }, 'data'],
      ['norme_cerca', { domanda: 'appalti', tipo: 'circolare' }, 'tipo'],
      ['norme_cerca', { domanda: 'appalti', includi: ['xyz'] }, 'includi'],
      ['norme_cerca', { domanda: 'appalti', leggi: 'd.lgs. 36/2023' }, 'leggi'],
      ['norme_cerca', { domanda: 'appalti', leggi: Array.from({ length: 11 }, () => 'x') }, 'leggi'],
      ['norme_articolo', { documento: 'd.lgs. 36/2023' }, 'articolo'],
      ['norme_articolo', { articolo: '1' }, 'documento'],
      ['norme_articolo', { documento: 'x', articolo: '1', parte: 0 }, 'parte'],
      ['norme_indice', {}, 'documento'],
      ['norme_elenco', { pagina: 'due' }, 'pagina'],
      ['norme_inventato', {}, 'inesistente'],
    ] as const) {
      const out = await svc.run(name, args, medio);
      expect(JSON.parse(out.text).error, name + JSON.stringify(args)).toContain(msg);
      expect(out.step.error).toBeTruthy();
    }
    expect(norme.search).not.toHaveBeenCalled();
    expect(norme.article).not.toHaveBeenCalled();
  });

  it('norme_articolo: testo completo; numero come numero; allegato passato; errore del servizio come testo', async () => {
    const { svc, norme } = tools();
    const out = await svc.run('norme_articolo', { documento: 'regolamento incentivi', articolo: 4, data: '2026-01-15', allegato: 'II.14' }, medio);
    expect(norme.article).toHaveBeenCalledWith('regolamento incentivi', '4', '2026-01-15', 'II.14');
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
    const err = await missing.svc.run('norme_articolo', { documento: 'regolamento', articolo: '1' }, medio);
    expect(JSON.parse(err.text)).toEqual({ error: '«regolamento» corrisponde a più documenti: A; B' });
  });

  it('norme_articolo lungo: elenco dei commi, poi un comma, poi una parte', async () => {
    const long = { ...article, source: 'normattiva' as const, kind: 'legge' as const, text: commi(6, 1500) };
    const { svc } = tools({ article: vi.fn().mockResolvedValue(long) });
    const index = JSON.parse((await svc.run('norme_articolo', { documento: 'x', articolo: '1' }, medio)).text);
    expect(index.testo).toBeUndefined();
    expect(index.commi.map((c: { comma: string }) => c.comma)).toEqual(['1', '2', '3', '4', '5', '6']);
    for (const c of index.commi as { inizio: string }[]) expect(c.inizio.length).toBeLessThanOrEqual(101);
    expect(index.nota).toMatch(/comma.*parte/);
    expect(index.avviso).toContain('Gazzetta Ufficiale');
    const third = JSON.parse((await svc.run('norme_articolo', { documento: 'x', articolo: '1', comma: 3 }, medio)).text);
    expect(third.comma).toBe('3');
    expect(third.testo.startsWith('3. ')).toBe(true);
    expect(third.testo).toContain('fine 3.');
    const missingComma = JSON.parse((await svc.run('norme_articolo', { documento: 'x', articolo: '1', comma: '9' }, medio)).text);
    expect(missingComma.error).toMatch(/comma 9.*1, 2, 3/);
    const part = await svc.run('norme_articolo', { documento: 'x', articolo: '1', parte: 2 }, medio);
    expect(part.text.length).toBeLessThanOrEqual(6000);
    expect(JSON.parse(part.text).nota).toMatch(/parte 2 di \d+/);
  });

  it('norme_articolo senza commi numerati e oltre il limite: pagine, mai testo tagliato in silenzio', async () => {
    const text = Array.from({ length: 40 }, (_, i) => `Paragrafo ${i} ${'parola '.repeat(40).trim()}`).join('\n\n');
    const { svc } = tools({ article: vi.fn().mockResolvedValue({ ...article, text }) });
    const first = JSON.parse((await svc.run('norme_articolo', { documento: 'x', articolo: '1' }, CONTEXT_PRESETS.piccolo)).text);
    expect(first.nota).toMatch(/parte 1 di (\d+)/);
    const n = Number(/parte 1 di (\d+)/.exec(first.nota)![1]);
    const pieces = [first.testo];
    for (let p = 2; p <= n; p++) pieces.push(JSON.parse((await svc.run('norme_articolo', { documento: 'x', articolo: '1', parte: p }, CONTEXT_PRESETS.piccolo)).text).testo);
    expect(pieces.join('\n\n')).toBe(text);
    expect(JSON.parse((await svc.run('norme_articolo', { documento: 'x', articolo: '1', parte: n + 1 }, CONTEXT_PRESETS.piccolo)).text).error).toMatch(/parte/);
  });

  it('norme_articolo: nota del servizio riportata (numerazione ripetuta)', async () => {
    const { svc } = tools({ article: vi.fn().mockResolvedValue({ ...article, note: 'Altri articoli 1: Parte II' }) });
    expect(JSON.parse((await svc.run('norme_articolo', { documento: 'x', articolo: '1' }, medio)).text).nota).toContain('Parte II');
  });

  it('norme_indice: primo livello sotto 2.000 caratteri, sezione su richiesta', async () => {
    const nodes = [
      { level: 2, title: 'Parte I', annex: null, children: [{ level: 4, title: 'Art. 1', annex: null, children: [] }] },
      ...Array.from({ length: 60 }, (_, i) => ({
        level: 2,
        title: `Allegato I.${i} – Titolo lungo dell'allegato numero ${i}`,
        annex: `I.${i}`,
        children: [{ level: 4, title: 'Art. 1 – Oggetto', annex: `I.${i}`, children: [] }],
      })),
    ];
    const outlineOf = vi.fn().mockResolvedValue({ doc: { id: 'd1', title: 'Codice', reference: 'D.Lgs. 36/2023', source: 'normattiva' }, nodes });
    const { svc } = tools({ outlineOf });
    const top = await svc.run('norme_indice', { documento: 'codice' }, CONTEXT_PRESETS.grande);
    expect(top.text.length).toBeLessThan(2000);
    expect(JSON.parse(top.text).indice).toMatch(/Allegati \(60\): I\.0, I\.1,.*I\.59\./);
    const one = JSON.parse((await svc.run('norme_indice', { documento: 'codice', sezione: 'I.3' }, medio)).text);
    expect(one.indice).toContain('Art. 1 – Oggetto');
    expect(outlineOf).toHaveBeenCalledWith('codice');
  });

  it('norme_indice senza sezione: tutte le etichette degli allegati, anche se sono 41 e il profilo è piccolo', async () => {
    const labels = Array.from({ length: 41 }, (_, i) => `II.${i + 1}`);
    const nodes = [
      { level: 2, title: 'LIBRO I DEI PRINCIPI', annex: null, children: [{ level: 4, title: 'Art. 1', annex: null, children: [] }] },
      ...labels.map((l) => ({
        level: 2,
        title: `Allegato ${l} – Titolo piuttosto lungo dell'allegato con molte parole di descrizione`,
        annex: l,
        children: [{ level: 4, title: 'Art. 1', annex: l, children: [] }],
      })),
    ];
    const outlineOf = vi.fn().mockResolvedValue({ doc: { id: 'd1', title: 'Codice', reference: 'D.Lgs. 36/2023', source: 'normattiva' }, nodes });
    const { svc } = tools({ outlineOf });
    const top = await svc.run('norme_indice', { documento: 'codice' }, CONTEXT_PRESETS.piccolo);
    expect(top.text.length).toBeLessThan(2000);
    const indice = JSON.parse(top.text).indice as string;
    for (const l of labels) expect(indice).toMatch(new RegExp(`\\b${l.replace('.', '\\.')}\\b`));
    // Sezione inesistente: l'elenco delle sezioni tagliato, non sostituito da «… e altri 1».
    const miss = JSON.parse((await svc.run('norme_indice', { documento: 'codice', sezione: 'zzz' }, CONTEXT_PRESETS.piccolo)).text).indice as string;
    expect(miss).toMatch(/Nessuna sezione «zzz»/);
  });

  it('norme_articolo a parti: JSON mai oltre maxChars, anche con testo pieno di a capo e virgolette e metadati lunghi', async () => {
    const text = Array.from({ length: 400 }, (_, i) => `"${i}"\n"x"\n`).join('\n');
    const heavy = { ...article, source: 'normattiva' as const, title: 'T'.repeat(400), heading: 'H'.repeat(400), note: 'N'.repeat(3000), text };
    const { svc } = tools({ article: vi.fn().mockResolvedValue(heavy) });
    for (const parte of [1, 2]) {
      const out = await svc.run('norme_articolo', { documento: 'x', articolo: '1', parte }, CONTEXT_PRESETS.piccolo);
      expect(out.text.length).toBeLessThanOrEqual(4000);
      expect(JSON.parse(out.text).testo.length).toBeGreaterThan(0);
    }
  });

  it('norme_cerca con una sola legge in «leggi»: niente tetto per documento, niente invito a usare «leggi»', async () => {
    const search = vi.fn().mockResolvedValue(result([hit()], { alsoIn: [{ documentId: 'id-d.lgs. 36/2023', title: 'Codice', reference: 'D.Lgs. 36/2023', count: 3 }] }));
    const { svc } = tools({ search });
    const body = JSON.parse((await svc.run('norme_cerca', { domanda: 'direttore', leggi: ['d.lgs. 36/2023'] }, medio)).text);
    expect(search.mock.calls[0]![1]).toMatchObject({ perDocument: 5 });
    expect(body.nota).not.toContain('«leggi»');
  });

  it('norme_elenco: righe compatte, pagina, totale e nota se ce ne sono altre', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({ id: `id${i}`, reference: `L. ${i}/2020`, title: `Titolo ${'x'.repeat(200)}`, kind: 'legge' }));
    const listDocuments = vi.fn().mockResolvedValue({ rows, total: 40 });
    const { svc } = tools({ listDocuments });
    const body = JSON.parse((await svc.run('norme_elenco', { testo: 'legge', tipo: 'legge' }, medio)).text);
    expect(listDocuments).toHaveBeenCalledWith({ testo: 'legge', tipo: 'legge', pagina: 1 });
    expect(body.documenti).toHaveLength(25);
    expect(body.documenti[0]).toMatch(/^id0 \| L\. 0\/2020 \| Titolo x+…$/);
    expect(body.documenti[0].length).toBeLessThan(120);
    expect(body).toMatchObject({ pagina: 1, totale: 40, nota: expect.stringContaining('15 altri') });
  });
});
