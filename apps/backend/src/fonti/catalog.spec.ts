import { describe, expect, it } from 'vitest';
import { ENTE_TIPI } from '@attipa/shared-types';
import { CATALOG, catalogEntry } from './catalog.js';

const EXPECTED = [
  'statuto',
  'regolamento_consiglio',
  'regolamento_uffici',
  'macrostruttura',
  'regolamento_contabilita',
  'regolamento_controlli',
  'dup',
  'bilancio_previsione',
  'peg',
  'piao',
  'variazione_bilancio',
  'assestamento',
  'riaccertamento',
  'rendiconto',
  'bilancio_consolidato',
  'piano_flussi_cassa',
  'piano_strategico_metropolitano',
  'smvp',
  'relazione_performance',
  'codice_comportamento',
  'composizione_giunta',
  'incarico_dirigente',
  'incarico_eq',
  'segretario',
  'rpct',
  'rtd',
  'dpo',
  'datore_lavoro',
  'gestore_antiriciclaggio',
  'responsabile_conservazione',
  'oiv_ndv',
  'revisore',
  'regolamento_entrate',
  'regolamento_contributi',
  'regolamento_incentivi',
  'regolamento_edilizio',
  'regolamento_polizia_locale',
  'manuale_gestione_documentale',
];

describe('catalogo delle fonti', () => {
  it('chiavi univoche e voci attese', () => {
    const keys = CATALOG.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of EXPECTED) expect(catalogEntry(k), k).toBeDefined();
  });

  it('ogni voce completa per i quattro tipi di ente', () => {
    for (const e of CATALOG) {
      for (const t of ENTE_TIPI) {
        expect(e.regole[t], `${e.key} regole ${t}`).toBeDefined();
        expect(e.organo[t], `${e.key} organo ${t}`).toBeTruthy();
      }
      expect(e.at.ramo, e.key).toBeTruthy();
      expect(e.citazione, e.key).toContain('{');
      expect(e.base, e.key).toBeTruthy();
    }
  });

  it('coerenza per tipo di validità', () => {
    for (const e of CATALOG) {
      if (e.validita === 'incarico') expect(e.ruoli?.length, e.key).toBeGreaterThan(0);
      else expect(e.ruoli, e.key).toBeUndefined();
      if (e.testo === 'richiesto') expect(['periodo', 'continua'], e.key).toContain(e.validita);
      if (e.validita === 'periodo') expect([1, 3], e.key).toContain(e.periodoAnni);
      if (e.validita === 'atto_annuale') expect(e.scadenza?.giorno && e.scadenza.mese, e.key).toBeTruthy();
    }
  });

  it('differenze per tipo di ente del report', () => {
    expect(catalogEntry('regolamento_edilizio')!.regole.provincia.livello).toBe('non_applicabile');
    expect(catalogEntry('piano_strategico_metropolitano')!.regole.citta_metropolitana.livello).toBe('obbligatorio');
    expect(catalogEntry('piano_strategico_metropolitano')!.regole.comune.livello).toBe('non_applicabile');
    expect(catalogEntry('piao')!.organo.provincia).toMatch(/decreto del Presidente/);
    expect(catalogEntry('piao')!.daVerificare).toBeTruthy();
    expect(catalogEntry('incarico_dirigente')!.perStruttura).toBe(true);
  });
});
