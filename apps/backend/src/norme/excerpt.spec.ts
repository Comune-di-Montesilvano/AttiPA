import { describe, expect, it } from 'vitest';
import { excerpt, pages, splitCommi } from './excerpt.js';

const ART =
  '1. Le fasi di gestione della spesa sono la prenotazione e le altre previste.\n\n' +
  '2. Costituisce impegno di spesa ogni obbligazione giuridicamente perfezionata, con determinazione della somma da pagare e del soggetto creditore.\n\n' +
  '2-bis. Il visto di regolarità contabile rende esecutivo il provvedimento.';

describe('excerpt', () => {
  it('finestra attorno alla prima parola cercata, con il comma che la contiene', () => {
    const e = excerpt(ART, 'impegno di spesa', 80);
    expect(e.text).toContain('impegno');
    expect(e.text.length).toBeLessThanOrEqual(82);
    expect(e.comma).toBe('2');
  });

  it('parole con desinenza diversa (prime 5 lettere) e maiuscole', () => {
    expect(excerpt(ART, 'REGOLARE contabili', 60).comma).toBe('2-bis');
  });

  it('nessuna parola trovata: inizio del testo e primo comma', () => {
    const e = excerpt(ART, 'compensi tecnici', 50);
    expect(e.text.startsWith('1. Le fasi')).toBe(true);
    expect(e.text.endsWith('…')).toBe(true);
    expect(e.comma).toBe('1');
  });

  it('testo corto: intero, senza puntini; nessun comma numerato → null', () => {
    expect(excerpt('Il Consiglio approva.', 'consiglio', 100)).toEqual({ text: 'Il Consiglio approva.', comma: null });
  });
});

describe('splitCommi', () => {
  it('un elemento per comma numerato, premessa a parte', () => {
    expect(splitCommi('Premessa.\n\n' + ART).map((c) => c.comma)).toEqual(['', '1', '2', '2-bis']);
  });

  it('senza commi numerati: un solo elemento', () => {
    expect(splitCommi('Testo unico.\n\nAltro paragrafo.')).toEqual([{ comma: '', text: 'Testo unico.\n\nAltro paragrafo.' }]);
  });
});

describe('pages', () => {
  it('pezzi entro il limite, a confine di paragrafo, che ricompongono il testo', () => {
    const text = Array.from({ length: 12 }, (_, i) => `Paragrafo ${i} ${'parola '.repeat(20).trim()}.`).join('\n\n');
    const p = pages(text, 400);
    expect(p.length).toBeGreaterThan(1);
    for (const x of p) expect(x.length).toBeLessThanOrEqual(400);
    expect(p.join('\n\n')).toBe(text);
  });

  it('paragrafo più lungo del limite tagliato a frasi', () => {
    const para = Array.from({ length: 30 }, (_, i) => `Frase ${i} del paragrafo.`).join(' ');
    for (const x of pages(para, 100)) expect(x.length).toBeLessThanOrEqual(100);
  });
});
