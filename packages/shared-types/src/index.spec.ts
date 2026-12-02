import { CONTEXT_LIMITS, CONTEXT_PRESETS, DEFAULT_CONTEXT_PROFILE, formatEuro, normalizeContextProfile, normalizeRetention } from './index';

describe('formatEuro', () => {
  it('punto per le migliaia (anche sotto 10.000) e virgola per i decimali', () => {
    expect(formatEuro(1234.56)).toBe('1.234,56 €');
    expect(formatEuro(1234567)).toBe('1.234.567,00 €');
    expect(formatEuro(0)).toBe('0,00 €');
  });

  it('arrotonda al centesimo i double di Firebird dialect 1', () => {
    expect(formatEuro(75.65000000000001)).toBe('75,65 €');
  });

  it('importi negativi (variazioni in diminuzione)', () => {
    expect(formatEuro(-1500.5)).toBe('-1.500,50 €');
  });
});

describe('normalizeContextProfile', () => {
  it('preimpostazioni con i valori concordati', () => {
    expect(CONTEXT_PRESETS.piccolo).toEqual({ preset: 'piccolo', maxChars: 4000, results: 4, excerptChars: 500, perDocument: 2, meaningOnly: 1, historyChars: 8000 });
    expect(CONTEXT_PRESETS.medio).toEqual({ preset: 'medio', maxChars: 6000, results: 5, excerptChars: 700, perDocument: 2, meaningOnly: 2, historyChars: 24000 });
    expect(CONTEXT_PRESETS.grande).toEqual({ preset: 'grande', maxChars: 15000, results: 8, excerptChars: 1500, perDocument: 3, meaningOnly: 3, historyChars: 100000 });
    expect(DEFAULT_CONTEXT_PROFILE).toEqual(CONTEXT_PRESETS.medio);
  });

  it('valori assenti o non validi: predefinito', () => {
    expect(normalizeContextProfile(null)).toEqual(CONTEXT_PRESETS.medio);
    expect(normalizeContextProfile('grande')).toEqual(CONTEXT_PRESETS.medio);
    expect(normalizeContextProfile({ preset: 'xyz' })).toEqual(CONTEXT_PRESETS.medio);
  });

  it('una preimpostazione vince sui valori passati', () => {
    expect(normalizeContextProfile({ preset: 'grande', results: 2 })).toEqual(CONTEXT_PRESETS.grande);
  });

  it('personalizzato: valori interi riportati nei limiti, mancanti o non numerici dal predefinito', () => {
    expect(normalizeContextProfile({ preset: 'personalizzato', results: 50, excerptChars: 10, maxChars: '9000', perDocument: 2.7 })).toEqual({
      preset: 'personalizzato',
      maxChars: 6000,
      results: 10,
      excerptChars: 200,
      perDocument: 3,
      meaningOnly: 2,
      historyChars: 24000,
    });
    expect(CONTEXT_LIMITS.maxChars).toEqual([2000, 15000]);
  });

  it('historyChars: limiti [4000, 400000]; profilo salvato senza il campo → quello del medio', () => {
    expect(CONTEXT_LIMITS.historyChars).toEqual([4000, 400000]);
    expect(normalizeContextProfile({ preset: 'personalizzato', historyChars: 999999 }).historyChars).toBe(400000);
    expect(normalizeContextProfile({ preset: 'personalizzato', historyChars: 10 }).historyChars).toBe(4000);
    const old = { preset: 'personalizzato', maxChars: 8000, results: 5, excerptChars: 700, perDocument: 2, meaningOnly: 2 };
    expect(normalizeContextProfile(old).historyChars).toBe(24000);
  });
});

describe('normalizeRetention', () => {
  it('predefinito 6 mesi, limiti [1, 36]', () => {
    expect(normalizeRetention(undefined)).toEqual({ mesi: 6 });
    expect(normalizeRetention({ mesi: 'x' })).toEqual({ mesi: 6 });
    expect(normalizeRetention({ mesi: 0 })).toEqual({ mesi: 1 });
    expect(normalizeRetention({ mesi: 99 })).toEqual({ mesi: 36 });
    expect(normalizeRetention({ mesi: 12.4 })).toEqual({ mesi: 12 });
  });
});
