import { describe, expect, it } from 'vitest';
import { AT_RAMO_ALTRI, type CatalogoItem, type ChecklistItem, type FonteVersione } from '@attipa/shared-types';
import {
  AREA_LABELS,
  ROLE_LABELS_UI,
  STATO_COLORS,
  STATO_LABELS,
  appointmentFormToDto,
  emptyAppointmentForm,
  emptyVersionForm,
  factFormToDto,
  dateOrToday,
  groupByArea,
  itDate,
  parseItDate,
  ramiDelCatalogo,
  ramiToDto,
  replacesField,
  versionFormFrom,
  linkTextDto,
  versionFormToDto,
  versioneLabel,
} from '../src/fonti-format';

const voce = (over: Partial<ChecklistItem>): ChecklistItem => ({
  key: 'k', nome: 'Voce', area: 'bilancio', livello: 'obbligatorio', stato: 'presente', organo: '', sourceId: null, avvisi: [], dove: { ramo: '' }, ...over,
});

describe('etichette', () => {
  it('ogni area, stato e ruolo ha un\'etichetta', () => {
    expect(Object.keys(AREA_LABELS)).toHaveLength(5);
    expect(STATO_LABELS.continuita).toBe('in continuità');
    expect(STATO_COLORS.mancante).toBe('red');
    expect(STATO_COLORS.presente).toBe('green');
    expect(ROLE_LABELS_UI.rpct).toBe('RPCT');
  });

  it('data digitata: GG/MM/AAAA (anche con punti, trattini, cifre singole) o ISO; non valida → null', () => {
    expect(parseItDate('15/03/2020')).toBe('2020-03-15');
    expect(parseItDate('5.3.2020')).toBe('2020-03-05');
    expect(parseItDate('05-03-2020')).toBe('2020-03-05');
    expect(parseItDate('2020-03-15')).toBe('2020-03-15');
    expect(parseItDate('31/02/2020')).toBeNull();
    expect(parseItDate('15/03/20')).toBeNull();
    expect(parseItDate('ieri')).toBeNull();
  });

  it('date italiane; vuoto → trattino', () => {
    expect(itDate('2026-03-10')).toBe('10/03/2026');
    expect(itDate(null)).toBe('—');
  });
});

describe('groupByArea', () => {
  it('gruppi nell\'ordine delle aree, senza gruppi vuoti', () => {
    const g = groupByArea([voce({ key: 'a', area: 'incarichi' }), voce({ key: 'b', area: 'statuto_regolamenti' }), voce({ key: 'c', area: 'incarichi' })]);
    expect(g.map((x) => x.area)).toEqual(['statuto_regolamenti', 'incarichi']);
    expect(g[1]!.items.map((i) => i.key)).toEqual(['a', 'c']);
    expect(g[1]!.label).toBe('Incarichi');
  });
});

describe('versioni', () => {
  const v: FonteVersione = {
    id: 'v1', sourceId: 's1', periodFrom: 2026, periodTo: 2028, organ: 'deliberazione del Consiglio comunale', number: '80', register: 'generale',
    registerUnit: null, actDate: '2025-12-20', executiveDate: null, validFrom: '2026-01-10', validTo: null, subject: '', atUrl: null,
    documentVersionId: null, documentVersionStatus: null, replacesId: null, notes: '',
  };

  it('etichetta con estremi e periodo', () => {
    expect(versioneLabel(v)).toBe('deliberazione del Consiglio comunale n. 80 del 20/12/2025 (2026-2028)');
    expect(versioneLabel({ ...v, periodFrom: 2025, periodTo: null })).toBe('deliberazione del Consiglio comunale n. 80 del 20/12/2025 (2025)');
    expect(versioneLabel({ ...v, periodFrom: null, periodTo: null })).toBe('deliberazione del Consiglio comunale n. 80 del 20/12/2025');
  });

  it('modulo → DTO: vuoti null, anni numerici, registro di settore solo se scelto', () => {
    const form = { ...emptyVersionForm('deliberazione della Giunta comunale'), number: ' 12 ', actDate: '2026-01-20', validFrom: '2026-01-31', periodFrom: '2026', registerUnit: 'Settore 05' };
    expect(versionFormToDto(form)).toEqual({
      periodFrom: 2026,
      periodTo: null,
      organ: 'deliberazione della Giunta comunale',
      number: '12',
      register: 'generale',
      registerUnit: null,
      actDate: '2026-01-20',
      executiveDate: null,
      validFrom: '2026-01-31',
      validTo: null,
      subject: '',
      atUrl: null,
      replacesId: null,
      documentVersionId: null,
      notes: '',
    });
    expect(versionFormToDto({ ...form, register: 'settore' }).registerUnit).toBe('Settore 05');
  });

  it('collega/scollega il testo: PUT completo con gli stessi estremi, cambia solo il testo', () => {
    const full = { ...v, validTo: '2026-12-31', atUrl: 'https://x', notes: 'n' };
    const linked = linkTextDto(full, 'dv9');
    expect(linked).toEqual({ ...versionFormToDto(versionFormFrom(full)), documentVersionId: 'dv9' });
    expect(linked.validFrom).toBe('2026-01-10');
    expect(linkTextDto({ ...full, documentVersionId: 'dv9' }, null).documentVersionId).toBeNull();
  });

  it('modulo da una versione esistente e ritorno: il testo collegato resta collegato', () => {
    expect(versionFormToDto(versionFormFrom({ ...v, documentVersionId: 'dv1' })).documentVersionId).toBe('dv1');
    const f = versionFormFrom(v);
    expect(f.periodFrom).toBe('2026');
    expect(f.validTo).toBe('');
    expect(versionFormToDto(f)).toMatchObject({ periodFrom: 2026, periodTo: 2028, validTo: null, number: '80' });
  });
});

describe('incarichi', () => {
  it('modulo → DTO: struttura e date vuote null, etichetta solo per «altro»', () => {
    const f = { ...emptyAppointmentForm(), role: 'rpct' as const, person: ' Anna Bianchi ', roleLabel: 'ignorata', actType: 'decreto del Sindaco', actNumber: '4', actDate: '2025-01-01', validFrom: '2025-01-02' };
    expect(appointmentFormToDto(f)).toEqual({
      role: 'rpct',
      roleLabel: null,
      person: 'Anna Bianchi',
      orgUnitId: null,
      interim: false,
      actType: 'decreto del Sindaco',
      actNumber: '4',
      actDate: '2025-01-01',
      validFrom: '2025-01-02',
      validTo: null,
      tiedToMandate: false,
      revokedOn: null,
      revokedByAct: null,
      notes: '',
    });
    expect(appointmentFormToDto({ ...f, role: 'altro', roleLabel: 'Responsabile SUAP' }).roleLabel).toBe('Responsabile SUAP');
  });
});

describe('revisione: numeri e date', () => {
  it('anno non intero (input parziale «-», testo) → errore, non null silenzioso', () => {
    const f = { ...emptyVersionForm('x'), number: '1', actDate: '2026-01-01', validFrom: '2026-01-01', periodFrom: '2026' };
    expect(() => versionFormToDto({ ...f, periodTo: '-' })).toThrow(/anno/i);
    expect(() => versionFormToDto({ ...f, periodFrom: 'abc' })).toThrow(/anno/i);
  });

  it("dati dell'ente: numeri non interi → errore; vuoti → null", () => {
    expect(factFormToDto({ asOf: '2026-01-01', population: 12000, employees: '', source: ' ISTAT ' })).toEqual({ asOf: '2026-01-01', population: 12000, employees: null, source: 'ISTAT' });
    expect(() => factFormToDto({ asOf: '2026-01-01', population: '-', employees: '', source: '' })).toThrow(/popolazione/i);
    expect(() => factFormToDto({ asOf: '2026-01-01', population: '', employees: 1.5, source: '' })).toThrow(/dipendenti/i);
  });

  it('data vuota → oggi (gli incarichi «in vigore» non diventano tutti)', () => {
    expect(dateOrToday('2026-03-10')).toBe('2026-03-10');
    expect(dateOrToday('')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('replacesField', () => {
  it('regolamenti e statuto: «modifica» con la citazione della catena', () => {
    expect(replacesField('continua')).toMatchObject({ label: 'Modifica la versione' });
    expect(replacesField('continua')!.description).toMatch(/vuoto = nuovo testo/);
  });
  it('piani e atti annuali: aggiorna o sostituisce; incarichi: nessun campo', () => {
    expect(replacesField('periodo')!.label).toBe('Aggiorna o sostituisce');
    expect(replacesField('atto_annuale')!.label).toBe('Aggiorna o sostituisce');
    expect(replacesField('periodo')!.description).toMatch(/stesso periodo/);
    expect(replacesField('atto_annuale')!.description).toMatch(/solo l'atto che sostituisce/);
    expect(replacesField('incarico')).toBeNull();
  });
});

describe('rami di Amministrazione Trasparente', () => {
  const voceCat = (ramo: string) => ({ at: { ramo } }) as CatalogoItem;
  it('elenco dei rami del catalogo, senza doppioni, ordinati, con quello delle fonti proprie', () => {
    expect(ramiDelCatalogo([voceCat('Bilanci › B'), voceCat('Disposizioni generali › A'), voceCat('Bilanci › B')])).toEqual([
      AT_RAMO_ALTRI,
      'Bilanci › B',
      'Disposizioni generali › A',
    ]);
  });
  it('salvataggio: indirizzi senza spazi, vuoti tolti', () => {
    expect(ramiToDto({ 'Bilanci › B': '  https://at.example/b ', 'Disposizioni generali › A': '   ' })).toEqual({ 'Bilanci › B': 'https://at.example/b' });
  });
});
