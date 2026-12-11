import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDraftSaver, draftOnOpen } from '../src/draft';

describe('bozza del messaggio', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('salva dopo una pausa di scrittura, solo l\'ultimo testo', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const d = createDraftSaver(save, 600);
    d.change('c1', 'Det');
    d.change('c1', 'Determina');
    await vi.advanceTimersByTimeAsync(599);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save.mock.calls).toEqual([['c1', 'Determina']]);
  });

  it('cambio conversazione o uscita: la bozza in attesa parte subito, per la sua conversazione', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const d = createDraftSaver(save, 600);
    d.change('c1', 'testo di c1');
    d.flush();
    expect(save.mock.calls).toEqual([['c1', 'testo di c1']]);
    d.flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('testo uguale a quello già salvato: nessuna richiesta; salvataggio fallito: riprova al cambio successivo', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('rete')).mockResolvedValue(undefined);
    const d = createDraftSaver(save, 600, { c1: 'iniziale' });
    d.change('c1', 'iniziale');
    await vi.advanceTimersByTimeAsync(600);
    expect(save).not.toHaveBeenCalled();
    d.change('c1', 'nuovo');
    await vi.advanceTimersByTimeAsync(600);
    d.change('c1', 'nuovo');
    await vi.advanceTimersByTimeAsync(600);
    expect(save.mock.calls).toEqual([['c1', 'nuovo'], ['c1', 'nuovo']]);
  });
});

describe('testo nella casella quando si apre una conversazione', () => {
  it("conversazione aperta dall'elenco: il suo testo salvato, quello in casella non la sovrascrive", () => {
    expect(draftOnOpen({ adopted: false, server: 'salvato', typed: 'altro' })).toEqual({ text: 'salvato', save: false });
  });
  it('chat nata dal testo che si sta scrivendo: resta quello scritto e si salva', () => {
    expect(draftOnOpen({ adopted: true, server: '', typed: 'Ricerca' })).toEqual({ text: 'Ricerca', save: true });
    expect(draftOnOpen({ adopted: true, server: 'vecchio', typed: 'Ricerca' })).toEqual({ text: 'Ricerca', save: true });
    expect(draftOnOpen({ adopted: true, server: 'vecchio', typed: '' })).toEqual({ text: 'vecchio', save: false });
  });
});
