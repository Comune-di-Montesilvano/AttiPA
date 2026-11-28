import { describe, expect, it } from 'vitest';
import { chunkMarkdown, MAX_CHUNK } from './chunks.js';

describe('chunkMarkdown', () => {
  it('un chunk per articolo, con il percorso dei titoli', () => {
    const chunks = chunkMarkdown('# Reg\n\n## Capo I – Norme\n\n#### Art. 1 – Oggetto\n\n1. Testo.\n\n#### Art. 2-bis\n\nAltro.');
    expect(chunks).toEqual([
      { ordinal: 0, heading: 'Capo I – Norme › Art. 1 – Oggetto', article: '1', text: '1. Testo.' },
      { ordinal: 1, heading: 'Capo I – Norme › Art. 2-bis', article: '2-bis', text: 'Altro.' },
    ]);
  });

  it('premesse prima del primo articolo: heading = titolo del documento', () => {
    const [first] = chunkMarkdown('# Regolamento incentivi\n\nIl Consiglio approva.\n\n#### Art. 1\n\nTesto.');
    expect(first).toEqual({ ordinal: 0, heading: 'Regolamento incentivi', article: null, text: 'Il Consiglio approva.' });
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
    expect(chunks).toEqual([{ ordinal: 0, heading: 'Art. unico', article: 'unico', text: 'Testo.' }]);
  });
});
