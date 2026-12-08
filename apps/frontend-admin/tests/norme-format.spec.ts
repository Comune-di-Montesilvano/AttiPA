import { describe, expect, it } from 'vitest';
import type { NormaDraft } from '@attipa/shared-types';
import { documentKindFor, draftFormFrom, formAfterSave, draftPatch, publishBlockers, publishWarnings } from '../src/norme-format';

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
  fonte: null,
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

describe('revisione', () => {
  it('campi obbligatori svuotati bloccano la pubblicazione (non vengono ignorati in silenzio)', () => {
    const d = draft();
    expect(publishBlockers(d, { ...draftFormFrom(d), validFrom: '' })).toContain('Indicare la data da cui il testo è vigente');
    expect(publishBlockers(d, { ...draftFormFrom(d), title: ' ' })).toContain('Indicare il titolo');
    expect(publishBlockers(d, { ...draftFormFrom(d), markdown: '  ' })).toContain('Il testo è vuoto');
  });

  it('dopo il salvataggio: modulo dal server solo se non è cambiato durante la richiesta', () => {
    const d = draft();
    const sent = { ...draftFormFrom(d), markdown: 'a' };
    const server = { ...d, markdown: 'a' };
    expect(formAfterSave(sent, sent, server)).toEqual(draftFormFrom(server));
    const typed = { ...sent, markdown: 'ab' };
    expect(formAfterSave(sent, typed, server)).toBe(typed);
  });
});
