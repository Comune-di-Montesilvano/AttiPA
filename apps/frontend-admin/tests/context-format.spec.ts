import { describe, expect, it } from 'vitest';
import { CONTEXT_LIMITS, CONTEXT_PRESETS, type ContextProfile } from '@attipa/shared-types';
import { CONTEXT_FIELDS, PRESET_OPTIONS, excludedLine, profileForPreset, profileLabel, scopeLabel } from '../src/context-format';

describe('PRESET_OPTIONS', () => {
  it('quattro scelte con la spiegazione del modello adatto', () => {
    expect(PRESET_OPTIONS.map((o) => o.value)).toEqual(['piccolo', 'medio', 'grande', 'personalizzato']);
    expect(PRESET_OPTIONS[0]!.description).toContain('8k');
    expect(PRESET_OPTIONS[1]!.description).toContain('32k');
    expect(PRESET_OPTIONS[2]!.description).toContain('128k');
  });
});

describe('CONTEXT_FIELDS', () => {
  it('sei campi numerici con i limiti condivisi', () => {
    expect(CONTEXT_FIELDS).toHaveLength(6);
    expect(CONTEXT_FIELDS.find((f) => f.key === 'historyChars')?.label).toBe('Caratteri di conversazione');
    for (const f of CONTEXT_FIELDS) {
      expect([f.min, f.max]).toEqual(CONTEXT_LIMITS[f.key]);
      expect(f.label.length).toBeGreaterThan(3);
    }
  });
});

describe('profileForPreset', () => {
  const current: ContextProfile = { preset: 'personalizzato', maxChars: 9000, results: 7, excerptChars: 900, perDocument: 4, meaningOnly: 0, historyChars: 24000 };
  it('preset noto → i suoi valori', () => {
    expect(profileForPreset('piccolo', current)).toEqual(CONTEXT_PRESETS.piccolo);
  });
  it('personalizzato → parte dai valori correnti', () => {
    expect(profileForPreset('personalizzato', CONTEXT_PRESETS.grande)).toEqual({ ...CONTEXT_PRESETS.grande, preset: 'personalizzato' });
  });
});

describe('profileLabel', () => {
  it('null = quello dell\'assistente; altrimenti il preset', () => {
    expect(profileLabel(null)).toBe("dell'assistente");
    expect(profileLabel(CONTEXT_PRESETS.grande)).toBe('grande');
    expect(profileLabel({ ...CONTEXT_PRESETS.medio, preset: 'personalizzato', results: 9 })).toBe('personalizzato (9 risultati, 6.000 caratteri)');
  });
});

describe('scopeLabel ed excludedLine', () => {
  it('etichetta della parte del testo', () => {
    expect(scopeLabel('corpo', null)).toBeNull();
    expect(scopeLabel('allegato', 'II.14')).toBe('allegato II.14');
    expect(scopeLabel('allegato', null)).toBe('allegato');
    expect(scopeLabel('transitorie', null)).toBe('norme transitorie');
  });
  it('riga degli esclusi solo se ce ne sono', () => {
    expect(excludedLine({ allegato: 0, transitorie: 0 })).toBeNull();
    expect(excludedLine({ allegato: 3, transitorie: 1 })).toBe('Esclusi dalla ricerca: 3 passaggi negli allegati, 1 nelle norme transitorie.');
    expect(excludedLine({ allegato: 0, transitorie: 2 })).toBe('Esclusi dalla ricerca: 2 passaggi nelle norme transitorie.');
  });
});
