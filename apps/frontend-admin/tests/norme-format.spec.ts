import { describe, expect, it } from 'vitest';
import type { NormaDraft } from '@attipa/shared-types';
import { documentKindFor, draftFormFrom, draftPatch, publishBlockers, publishWarnings } from '../src/norme-format';

const draft = (p: Partial<NormaDraft> = {}): NormaDraft => ({
  id: 'v1',
  documentId: 'd1',
  kind: 'regolamento',
  status: 'draft',
  validFrom: '2026-01-01',
  title: 'Regolamento incentivi',
  reference: 'DGC n. 1',
  markdown: '# R\n\n#### Art. 1\n\nTesto',
  warnings: [],
  articles: ['1'],
  ...p,
});

describe('documentKindFor', () => {
  it('DUP e PIAO (aree bilancio e performance) → piano; statuto e regolamenti → regolamento', () => {
    expect(documentKindFor({ area: 'bilancio' })).toBe('piano');
    expect(documentKindFor({ area: 'performance' })).toBe('piano');
    expect(documentKindFor({ area: 'statuto_regolamenti' })).toBe('regolamento');
    expect(documentKindFor({ area: 'organizzazione' })).toBe('regolamento');
  });
});

describe('draftPatch', () => {
  it('nessuna modifica → corpo vuoto', () => {
    const d = draft();
    expect(draftPatch(d, draftFormFrom(d))).toEqual({});
  });

  it('solo i campi cambiati: la data di vigenza non va inviata se uguale (testo collegato a una fonte → 409)', () => {
    const d = draft();
    expect(draftPatch(d, { ...draftFormFrom(d), markdown: 'nuovo' })).toEqual({ markdown: 'nuovo' });
    expect(draftPatch(d, { ...draftFormFrom(d), title: '  Nuovo titolo ', validFrom: '2026-02-01' })).toEqual({ title: 'Nuovo titolo', validFrom: '2026-02-01' });
  });

  it('data svuotata o titolo vuoto non inviati (il backend non li accetta)', () => {
    const d = draft();
    expect(draftPatch(d, { ...draftFormFrom(d), validFrom: '', title: '  ' })).toEqual({});
  });

  it('bozza senza data: form vuoto', () => {
    expect(draftFormFrom(draft({ validFrom: null })).validFrom).toBe('');
  });
});

describe('pubblicazione', () => {
  it('bloccata senza data o con modifiche non salvate', () => {
    const d = draft({ validFrom: null });
    expect(publishBlockers(d, draftFormFrom(d))).toEqual(['Indicare la data da cui il testo è vigente']);
    const e = draft();
    expect(publishBlockers(e, { ...draftFormFrom(e), markdown: 'x' })).toEqual(['Salvare le modifiche prima di pubblicare']);
    expect(publishBlockers(e, draftFormFrom(e))).toEqual([]);
  });

  it('avvisi: regolamento senza articoli riconosciuti; avvisi della conversione; il piano non ha articoli', () => {
    expect(publishWarnings(draft({ articles: [], warnings: ['1 pagine senza testo'] }))).toEqual([
      'Nessun articolo riconosciuto: controllare i titoli «Art. n» nel testo',
      '1 pagine senza testo',
    ]);
    expect(publishWarnings(draft({ kind: 'piano', articles: [] }))).toEqual([]);
  });
});
