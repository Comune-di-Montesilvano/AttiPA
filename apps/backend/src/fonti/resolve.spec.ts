import { describe, expect, it } from 'vitest';
import { catalogEntry } from './catalog.js';
import {
  addDays,
  attoAnnualeVigente,
  continuaVigente,
  esercizioRiferimento,
  incarichiStato,
  livelloPer,
  periodoVigente,
  type AppointmentLike,
  type VersionLike,
} from './resolve.js';

const e = (k: string) => catalogEntry(k)!;
const v = (id: string, validaDal: string, over: Partial<VersionLike> = {}): VersionLike => ({ id, validaDal, pubblicata: true, ...over });

describe('livelloPer', () => {
  it('soglie con il confronto della norma', () => {
    expect(livelloPer(e('peg'), 'comune', { popolazione: 4999 }).livello).toBe('facoltativo');
    expect(livelloPer(e('peg'), 'comune', { popolazione: 5000 }).livello).toBe('obbligatorio');
    // DUP semplificato «fino a» 5.000: 5.000 compreso.
    expect(livelloPer(e('dup'), 'comune', { popolazione: 5000 }).variante).toMatch(/semplificato/i);
    expect(livelloPer(e('dup'), 'comune', { popolazione: 5001 }).variante).toBeUndefined();
    expect(livelloPer(e('piao'), 'comune', { dipendenti: 49 }).variante).toMatch(/semplificato/i);
    expect(livelloPer(e('piao'), 'comune', { dipendenti: 50 }).variante).toBeUndefined();
  });

  it('dato dell\'ente mancante: livello più stringente con avviso', () => {
    const r = livelloPer(e('peg'), 'comune', null);
    expect(r.livello).toBe('obbligatorio');
    expect(r.avviso).toMatch(/dato dell'ente mancante: popolazione/);
    expect(livelloPer(e('regolamento_edilizio'), 'provincia', null)).toEqual({ livello: 'non_applicabile' });
  });
});

describe('periodoVigente', () => {
  const b25 = v('b25', '2025-01-20', { periodoDa: 2025, periodoA: 2027 });
  const b26 = v('b26', '2026-04-15', { periodoDa: 2026, periodoA: 2028 });

  it('trienni sovrapposti: vale quello che inizia nell\'anno', () => {
    expect(periodoVigente([b25, b26], '2026-04-15')).toMatchObject({ stato: 'presente', version: { id: 'b26' } });
    expect(periodoVigente([b25, b26], '2026-04-14')).toMatchObject({ stato: 'continuita', version: { id: 'b25' } });
    expect(periodoVigente([b25], '2026-03-10')).toMatchObject({ stato: 'continuita', version: { id: 'b25' } });
    expect(periodoVigente([], '2026-03-10')).toEqual({ stato: 'mancante' });
    expect(periodoVigente([b26], '2026-03-10')).toEqual({ stato: 'mancante' });
  });

  it('aggiornamenti nello stesso periodo e bozze', () => {
    const upd = v('upd', '2026-07-01', { periodoDa: 2026, periodoA: 2028 });
    expect(periodoVigente([b26, upd], '2026-06-30').version?.id).toBe('b26');
    expect(periodoVigente([b26, upd], '2026-07-01').version?.id).toBe('upd');
    expect(periodoVigente([{ ...b26, pubblicata: false }], '2026-05-01')).toEqual({ stato: 'mancante' });
  });

  it('cambio d\'anno', () => {
    expect(periodoVigente([b25, b26], '2026-12-31').version?.id).toBe('b26');
    expect(periodoVigente([b25, b26], '2027-01-01')).toMatchObject({ stato: 'continuita', version: { id: 'b26' } });
  });
});

describe('continuaVigente', () => {
  const v1 = v('v1', '2024-01-01', { validaAl: '2026-01-31' });
  const v2 = v('v2', '2026-02-01');
  it('confini inclusi', () => {
    expect(continuaVigente([v1, v2], '2026-01-31').version?.id).toBe('v1');
    expect(continuaVigente([v1, v2], '2026-02-01').version?.id).toBe('v2');
    expect(continuaVigente([v1, v2], '2023-12-31')).toEqual({ stato: 'mancante' });
  });
  it('solo versioni chiuse prima della data → scaduta', () => {
    expect(continuaVigente([v1], '2026-03-01')).toMatchObject({ stato: 'scaduta', version: { id: 'v1' } });
  });
});

describe('atti annuali', () => {
  it('esercizio di riferimento: scadenza passata', () => {
    expect(esercizioRiferimento(e('rendiconto'), '2026-05-10')).toBe(2025);
    expect(esercizioRiferimento(e('rendiconto'), '2026-04-30')).toBe(2024);
    expect(esercizioRiferimento(e('assestamento'), '2026-08-01')).toBe(2026);
    expect(esercizioRiferimento(e('assestamento'), '2026-07-31')).toBe(2025);
  });

  it('presente o mancante con il termine', () => {
    const r25 = v('r25', '2026-04-28', { periodoDa: 2025 });
    expect(attoAnnualeVigente(e('rendiconto'), [r25], '2026-05-10')).toMatchObject({ stato: 'presente', version: { id: 'r25' } });
    const m = attoAnnualeVigente(e('rendiconto'), [], '2026-05-10');
    expect(m.stato).toBe('mancante');
    expect(m.avviso).toMatch(/2025.*30\/04\/2026/);
  });
});

describe('incarichiStato', () => {
  const units = [
    { id: 'u1', validFrom: '2024-01-01', validTo: null },
    { id: 'u2', validFrom: '2024-01-01', validTo: null },
    { id: 'old', validFrom: '2020-01-01', validTo: '2023-12-31' },
  ];
  const a = (id: string, over: Partial<AppointmentLike>): AppointmentLike => ({ id, role: 'dirigente', orgUnitId: 'u1', interim: false, validFrom: '2025-01-01', validTo: null, revokedOn: null, ...over });

  it('per struttura: interim copre, struttura scoperta segnalata, strutture chiuse ignorate', () => {
    const d = e('incarico_dirigente');
    expect(incarichiStato(d, [a('x', {}), a('y', { orgUnitId: 'u2', interim: true, role: 'responsabile_servizio' })], units, '2026-03-01').stato).toBe('presente');
    const r = incarichiStato(d, [a('x', {})], units, '2026-03-01');
    expect(r.stato).toBe('mancante');
    expect(r.scoperte.map((u) => u.id)).toEqual(['u2']);
  });

  it('per struttura: segretario o vicesegretario assegnati alla struttura la coprono (Segreteria generale)', () => {
    const d = e('incarico_dirigente');
    const dir = a('x', {});
    expect(incarichiStato(d, [dir, a('s', { role: 'segretario', orgUnitId: 'u2' })], units, '2026-03-01')).toMatchObject({ stato: 'presente', scoperte: [] });
    expect(incarichiStato(d, [dir, a('v', { role: 'vicesegretario', orgUnitId: 'u2' })], units, '2026-03-01').stato).toBe('presente');
    // Il segretario non è tra i dirigenti attivi della voce.
    expect(incarichiStato(d, [dir, a('s', { role: 'segretario', orgUnitId: 'u2' })], units, '2026-03-01').attivi.map((x) => x.id)).toEqual(['x']);
    // Senza struttura, cessato o di un altro ruolo apicale (RPCT): non copre.
    expect(incarichiStato(d, [dir, a('s', { role: 'segretario', orgUnitId: null })], units, '2026-03-01').stato).toBe('mancante');
    expect(incarichiStato(d, [dir, a('s', { role: 'segretario', orgUnitId: 'u2', validTo: '2025-12-31' })], units, '2026-03-01').stato).toBe('mancante');
    expect(incarichiStato(d, [dir, a('r', { role: 'rpct', orgUnitId: 'u2' })], units, '2026-03-01').stato).toBe('mancante');
  });

  it('ruolo unico: scaduto, revocato, mancante', () => {
    const rpct = e('rpct');
    expect(incarichiStato(rpct, [a('p', { role: 'rpct', orgUnitId: null, validTo: '2025-12-31' })], units, '2026-03-01').stato).toBe('scaduta');
    expect(incarichiStato(rpct, [a('p', { role: 'rpct', orgUnitId: null, revokedOn: '2026-03-01' })], units, '2026-03-01').stato).toBe('scaduta');
    expect(incarichiStato(rpct, [a('p', { role: 'rpct', orgUnitId: null, revokedOn: '2026-03-02' })], units, '2026-03-01').stato).toBe('presente');
    expect(incarichiStato(rpct, [], units, '2026-03-01').stato).toBe('mancante');
  });
});

describe('addDays', () => {
  it('bisestile e fine anno', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  });
});
