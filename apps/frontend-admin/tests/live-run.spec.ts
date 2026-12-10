import { describe, expect, it } from 'vitest';
import type { AssistantStreamEvent, LlmCallInfo } from '@attipa/shared-types';
import { applyEvent, currentLine, looksLooping, startRun } from '../src/live-run';

const call = (fine: string): LlmCallInfo => ({ durataMs: 5_000, promptTokens: 100, completionTokens: 20, reasoningTokens: 10, fine });
const run = (events: AssistantStreamEvent[], t0 = 0) => events.reduce((r, e, i) => applyEvent(r, e, t0 + i * 1000), startRun(t0));

describe('risposta in corso', () => {
  it('il ragionamento resta legato alla sua chiamata; la successiva riparte da zero', () => {
    const r = run([
      { tipo: 'ragionamento', delta: 'penso ' },
      { tipo: 'ragionamento', delta: 'ancora' },
      { tipo: 'chiamata', chiamata: call('tool_calls') },
      { tipo: 'passo', strumento: 'norme_articolo', parametri: { articolo: '3' } },
      { tipo: 'ragionamento', delta: 'letto' },
    ]);
    expect(r.chiamate.map((c) => [c.info?.fine ?? null, c.ragionamento])).toEqual([
      ['tool_calls', 'penso ancora'],
      [null, 'letto'],
    ]);
    expect(r.passi).toEqual(['norme_articolo: articolo=3']);
    expect(r.pezzi).toBe(1);
    expect(r.fase).toBe('ragiona');
  });

  it('fasi: scrive, poi strumenti dopo una chiamata con tool_calls; ricomincia azzera il testo', () => {
    expect(run([{ tipo: 'testo', delta: 'a' }]).fase).toBe('scrive');
    expect(run([{ tipo: 'chiamata', chiamata: call('tool_calls') }]).fase).toBe('strumenti');
    expect(run([{ tipo: 'chiamata', chiamata: call('stop') }]).fase).toBe('attesa');
    expect(run([{ tipo: 'testo', delta: 'bozza' }, { tipo: 'ricomincia' }]).testo).toBe('');
  });

  it('riga della chiamata in corso: fase, tempo, token stimati e velocità', () => {
    const r = run([{ tipo: 'ragionamento', delta: 'x' }, { tipo: 'ragionamento', delta: 'y' }], 0);
    expect(currentLine(r, 65_000)).toBe('ragiona · 1 min 5 s · ≈ 2 token · 0,0 token/s');
    const big = { ...r, pezzi: 2_345 };
    expect(currentLine(big, 50_000)).toBe('ragiona · 50 s · ≈ 2.345 token · 46,9 token/s');
    expect(currentLine(startRun(0), 3_000)).toBe('in attesa del modello · 3 s');
  });

  it('tempo e velocità dal primo frammento del modello, non dalla fine degli strumenti', () => {
    const r = run([{ tipo: 'chiamata', chiamata: call('tool_calls') }], 0);
    const gen = applyEvent(applyEvent(r, { tipo: 'ragionamento', delta: 'a' }, 30_000), { tipo: 'ragionamento', delta: 'b' }, 31_000);
    expect(currentLine(gen, 32_000)).toBe('ragiona · 2 s · ≈ 2 token · 1,0 token/s');
  });

  it('esecuzione degli strumenti: solo il tempo', () => {
    const r = run([{ tipo: 'chiamata', chiamata: call('tool_calls') }], 10_000);
    expect(currentLine(r, 14_000)).toBe('esegue gli strumenti · 4 s');
  });
});

describe('ragionamento che gira a vuoto', () => {
  const frase = "Actually, the threshold for the dedicated account is 150,000 euro, let me recall the exact text";
  it('stessa frase ripetuta più volte → sì', () => {
    expect(looksLooping(`Inizio.\n${frase}.\nAltro pensiero diverso dal resto.\n${frase}.\n${frase}.`)).toBe(true);
  });
  it('ragionamento normale o frasi brevi ripetute → no', () => {
    expect(looksLooping(`${frase}.\nOra leggo l'articolo 3 con lo strumento.\n${frase}.`)).toBe(false);
    expect(looksLooping('Let me think.\nLet me think.\nLet me think.\nLet me think.')).toBe(false);
  });
});
