import { describe, expect, it } from 'vitest';
import { outline, renderOutline } from './outline.js';

const MD = [
  '# Codice di prova',
  '## Parte I – Principi',
  '#### Art. 1 – Risultato',
  'Testo.',
  '## Parte II – Procedure',
  '### Sezione I',
  '#### Art. 2 – Affidamento',
  'Testo.',
  '#### Art. 3',
  'Testo.',
  '## Allegato I.1 – Definizioni',
  '#### Art. 1',
  'Testo.',
  '## Allegato II.14 – Direzione dei lavori',
  '#### Art. 1 – Direttore dei lavori',
  'Testo.',
  '#### Art. 2 – Direttore dell\'esecuzione',
  'Testo.',
  '### Tabella A',
  'Valori.',
].join('\n\n');

describe('outline', () => {
  it('albero dei titoli con l\'allegato di ogni nodo', () => {
    const nodes = outline(MD);
    expect(nodes.map((n) => [n.title, n.annex])).toEqual([
      ['Parte I – Principi', null],
      ['Parte II – Procedure', null],
      ['Allegato I.1 – Definizioni', 'I.1'],
      ['Allegato II.14 – Direzione dei lavori', 'II.14'],
    ]);
    expect(nodes[1]!.children[0]!.title).toBe('Sezione I');
    expect(nodes[1]!.children[0]!.children.map((c) => c.title)).toEqual(['Art. 2 – Affidamento', 'Art. 3']);
  });

  it('documento senza parti: articoli al primo livello', () => {
    expect(outline('# R\n\n#### Art. 1\n\nA.\n\n#### Art. 2\n\nB.').map((n) => n.title)).toEqual(['Art. 1', 'Art. 2']);
  });
});

describe('renderOutline', () => {
  it('senza sezione: parti e allegati, senza gli articoli degli allegati', () => {
    const t = renderOutline(outline(MD), undefined, 2000);
    expect(t.length).toBeLessThan(2000);
    expect(t).toContain('Parte II – Procedure (2 articoli)');
    expect(t).toContain('Allegato II.14 – Direzione dei lavori (2 articoli)');
    expect(t).not.toContain('Direttore dei lavori');
  });

  it('con sezione: i figli del nodo indicato, per etichetta di allegato o parole del titolo', () => {
    expect(renderOutline(outline(MD), 'II.14', 2000)).toContain('Art. 2 – Direttore dell\'esecuzione');
    expect(renderOutline(outline(MD), 'II.14', 2000)).toContain('Tabella A');
    expect(renderOutline(outline(MD), 'procedure', 2000)).toContain('Art. 3');
  });

  it('sezione inesistente: messaggio con le sezioni disponibili', () => {
    expect(renderOutline(outline(MD), 'IX.9', 2000)).toMatch(/Nessuna sezione «IX\.9».*Allegato I\.1/s);
  });

  it('oltre il limite: tagliato con «e altri N»', () => {
    const many = '# R\n\n' + Array.from({ length: 200 }, (_, i) => `## Parte ${i} – Titolo abbastanza lungo della parte\n\n#### Art. ${i}\n\nA.`).join('\n\n');
    const t = renderOutline(outline(many), undefined, 1000);
    expect(t.length).toBeLessThanOrEqual(1000);
    expect(t).toMatch(/e altri \d+/);
  });
});
