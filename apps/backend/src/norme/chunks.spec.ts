import { describe, expect, it } from 'vitest';
import { chunkMarkdown, MAX_CHUNK } from './chunks.js';

describe('chunkMarkdown', () => {
  it('un chunk per articolo, con il percorso dei titoli', () => {
    const chunks = chunkMarkdown('# Reg\n\n## Capo I – Norme\n\n#### Art. 1 – Oggetto\n\n1. Testo.\n\n#### Art. 2-bis\n\nAltro.');
    expect(chunks).toEqual([
      { ordinal: 0, heading: 'Capo I – Norme › Art. 1 – Oggetto', article: '1', text: '1. Testo.', scope: 'corpo', annex: null },
      { ordinal: 1, heading: 'Capo I – Norme › Art. 2-bis', article: '2-bis', text: 'Altro.', scope: 'corpo', annex: null },
    ]);
  });

  it('premesse prima del primo articolo: heading = titolo del documento', () => {
    const [first] = chunkMarkdown('# Regolamento incentivi\n\nIl Consiglio approva.\n\n#### Art. 1\n\nTesto.');
    expect(first).toEqual({ ordinal: 0, heading: 'Regolamento incentivi', article: null, text: 'Il Consiglio approva.', scope: 'corpo', annex: null });
  });

  it('sezione dentro un capo; un nuovo capo azzera la sezione', () => {
    const chunks = chunkMarkdown('# R\n\n## Capo I\n\n### Sezione II\n\n#### Art. 3\n\nA.\n\n## Capo II\n\n#### Art. 4\n\nB.');
    expect(chunks.map((c) => c.heading)).toEqual(['Capo I › Sezione II › Art. 3', 'Capo II › Art. 4']);
  });

  it('articolo lungo spezzato per comma, stesso heading e articolo', () => {
    const commi = Array.from({ length: 10 }, (_, i) => `${i + 1}. ${'parola '.repeat(70).trim()}.`);
    const chunks = chunkMarkdown(`# R\n\n#### Art. 7 – Lungo\n\n${commi.join('\n\n')}`);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.article).toBe('7');
      expect(c.heading).toBe('Art. 7 – Lungo');
      expect(c.text.length).toBeLessThanOrEqual(MAX_CHUNK);
    }
    expect(chunks.map((c) => c.text).join('\n\n')).toBe(commi.join('\n\n'));
  });

  it('paragrafo unico oltre il limite tagliato a frasi', () => {
    const para = Array.from({ length: 60 }, (_, i) => `Frase numero ${i} del paragrafo molto lungo.`).join(' ');
    const chunks = chunkMarkdown(`# R\n\n#### Art. 1\n\n${para}`);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(MAX_CHUNK);
  });

  it('articolo unico; articoli senza testo non producono chunk', () => {
    const chunks = chunkMarkdown('# L\n\n#### Art. 1\n\n#### Art. unico\n\nTesto.');
    expect(chunks).toEqual([{ ordinal: 0, heading: 'Art. unico', article: 'unico', text: 'Testo.', scope: 'corpo', annex: null }]);
  });

  describe('scope e allegato', () => {
    const one = (md: string) => chunkMarkdown(md).map((c) => ({ heading: c.heading, article: c.article, scope: c.scope, annex: c.annex }));

    it('articolo abrogato: solo la nota di abrogazione, anche con il rimando a nota finale', () => {
      const md =
        '# TUEL\n\n## SERVIZI\n\n#### Art. 113\n\n((ARTICOLO ABROGATO DAL D.LGS. 23 DICEMBRE 2022, N. 201))\n\n' +
        '#### Art. 58\n\n((ARTICOLO ABROGATO DALLA L. 31 DICEMBRE 2012, N. 235)) ((63))\n\n' +
        '#### Art. 182 – Fasi della spesa\n\n1. Le fasi di gestione della spesa sono l\'impegno, la liquidazione.\n\n' +
        '#### Art. 5\n\n1. ((Testo modificato)) del comma, non abrogato.';
      expect(chunkMarkdown(md).map((c) => c.scope)).toEqual(['abrogato', 'abrogato', 'corpo', 'corpo']);
    });

    it('norme transitorie dalla rubrica o, senza rubrica, dal titolo della parte', () => {
      const md =
        '# TUEL\n\n## Disposizioni transitorie ed abrogazioni\n\n#### Art. 273 – Norme transitorie\n\nA.\n\n' +
        '## PARTE III DISPOSIZIONI TRANSITORIE, DI COORDINAMENTO E ABROGAZIONI\n\n#### Art. 224\n\nB.\n\n' +
        "## LIBRO V DEL CONTENZIOSO E DELL'AUTORITÀ NAZIONALE ANTICORRUZIONE. DISPOSIZIONI FINALI E TRANSITORIE PARTE I DEL CONTENZIOSO\n\n" +
        '#### Art. 209 – Ricorsi\n\nC.\n\n#### Art. 274 – Norme abrogate\n\nD.\n\n#### Art. 226 – Abrogazioni e disposizioni finali\n\nE.';
      expect(chunkMarkdown(md).map((c) => c.scope)).toEqual(['transitorie', 'transitorie', 'corpo', 'transitorie', 'transitorie']);
    });

    it('allegato con etichetta: percorso azzerato, articoli dell\'allegato', () => {
      const md =
        '# Codice\n\n## PARTE III DISPOSIZIONI TRANSITORIE\n\n#### Art. 229 – Entrata in vigore\n\nX.\n\n' +
        "## Allegato II.14-bis – Esecuzione\n\n#### Art. 2\n\n1. Il direttore.\n\n### Tabella A\n\nValori.\n\n## Parte II\n\n#### Art. 3\n\nY.";
      expect(one(md)).toEqual([
        { heading: 'PARTE III DISPOSIZIONI TRANSITORIE › Art. 229 – Entrata in vigore', article: '229', scope: 'corpo', annex: null },
        { heading: 'Allegato II.14-bis – Esecuzione › Art. 2', article: '2', scope: 'allegato', annex: 'II.14-bis' },
        { heading: 'Allegato II.14-bis – Esecuzione › Tabella A', article: null, scope: 'allegato', annex: 'II.14-bis' },
        { heading: 'Parte II › Art. 3', article: '3', scope: 'corpo', annex: null },
      ]);
    });

    it('etichetta di allegato con spazi (codice civile) fino a « – », al massimo 32 caratteri', () => {
      const md =
        '# R.D.\n\n## Allegato CODICE CIVILE\n\n#### Art. 314/2\n\nTesto.\n\n## Allegato Disposizioni sulla legge in generale – Preleggi\n\n#### Art. 1\n\nFonti.';
      expect(one(md)).toEqual([
        { heading: 'Allegato CODICE CIVILE › Art. 314/2', article: '314/2', scope: 'allegato', annex: 'CODICE CIVILE' },
        { heading: 'Allegato Disposizioni sulla legge in generale – Preleggi › Art. 1', article: '1', scope: 'allegato', annex: 'Disposizioni sulla legge in gene' },
      ]);
    });

    it('allegato senza etichetta sotto una parte (TUEL, tabella)', () => {
      const md = '# TUEL\n\n## PARTE III DISPOSIZIONI TRANSITORIE\n\n### Allegato\n\nTabella A Valori.';
      expect(one(md)).toEqual([{ heading: 'Allegato', article: null, scope: 'allegato', annex: '' }]);
    });
  });
});
