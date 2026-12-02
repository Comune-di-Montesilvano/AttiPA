import { describe, expect, it } from 'vitest';
import { historyWindow } from './history.js';

const msg = (ordine: number, ruolo: 'user' | 'assistant', chars: number) => ({ ordine, ruolo, contenuto: 'x'.repeat(chars) });

describe('historyWindow', () => {
  it('sotto soglia: niente da riassumere', () => {
    const m = [msg(1, 'user', 100), msg(2, 'assistant', 100), msg(3, 'user', 100)];
    expect(historyWindow(m, 0, 1000)).toEqual({ toSummarize: [], recent: m });
  });

  it('sopra soglia: riassume i più vecchi finché il resto scende sotto metà soglia', () => {
    const m = [msg(1, 'user', 400), msg(2, 'assistant', 400), msg(3, 'user', 400), msg(4, 'assistant', 200), msg(5, 'user', 100)];
    const w = historyWindow(m, 0, 1000);
    expect(w.toSummarize.map((x) => x.ordine)).toEqual([1, 2, 3]);
    expect(w.recent.map((x) => x.ordine)).toEqual([4, 5]);
    expect(w.recent.reduce((s, x) => s + x.contenuto.length, 0)).toBeLessThanOrEqual(500);
  });

  it("mai l'ultimo messaggio dell'utente, anche se da solo supera la soglia", () => {
    const m = [msg(1, 'user', 300), msg(2, 'assistant', 300), msg(3, 'user', 5000)];
    const w = historyWindow(m, 0, 1000);
    expect(w.toSummarize.map((x) => x.ordine)).toEqual([1, 2]);
    expect(w.recent.map((x) => x.ordine)).toEqual([3]);
  });

  it('i messaggi già riassunti non contano e non tornano', () => {
    const m = [msg(1, 'user', 5000), msg(2, 'assistant', 5000), msg(3, 'user', 100), msg(4, 'assistant', 100), msg(5, 'user', 100)];
    expect(historyWindow(m, 2, 1000)).toEqual({ toSummarize: [], recent: m.slice(2) });
  });
});
