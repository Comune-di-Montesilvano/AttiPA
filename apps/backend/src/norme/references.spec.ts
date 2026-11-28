import { describe, expect, it } from 'vitest';
import { lawTitle, referenceFromUrn, vigenzaDate } from './references.js';

describe('referenceFromUrn', () => {
  it('estremi brevi dai tipi più comuni', () => {
    expect(referenceFromUrn('urn:nir:stato:decreto.legislativo:2023-03-31;36')).toBe('D.Lgs. 31/03/2023, n. 36');
    expect(referenceFromUrn('urn:nir:stato:legge:1990-08-07;241')).toBe('L. 07/08/1990, n. 241');
    expect(referenceFromUrn('urn:nir:stato:decreto.legge:2020-03-17;18')).toBe('D.L. 17/03/2020, n. 18');
    expect(referenceFromUrn('urn:nir:stato:decreto.del.presidente.della.repubblica:2001-06-06;380')).toBe('D.P.R. 06/06/2001, n. 380');
    expect(referenceFromUrn('urn:nir:stato:regio.decreto:1942-03-16;262')).toBe('R.D. 16/03/1942, n. 262');
  });

  it('tipo sconosciuto e atto senza numero', () => {
    expect(referenceFromUrn('urn:nir:ministero.interno:decreto.ministeriale:2020-01-02;5')).toBe('decreto ministeriale 02/01/2020, n. 5');
    expect(referenceFromUrn('urn:nir:stato:costituzione:1947-12-27')).toBe('costituzione 27/12/1947');
  });
});

describe('vigenzaDate', () => {
  it('AAAAMMGG → AAAA-MM-GG; altro → null', () => {
    expect(vigenzaDate('20261128')).toBe('2026-11-28');
    expect(vigenzaDate('')).toBeNull();
    expect(vigenzaDate(null)).toBeNull();
    expect(vigenzaDate('2026-11-28')).toBe('2026-11-28');
  });
});

describe('lawTitle', () => {
  it('toglie il codice redazionale in coda', () => {
    expect(lawTitle('Codice dei contratti pubblici. (23G00044)')).toBe('Codice dei contratti pubblici.');
    expect(lawTitle('Approvazione del testo del Codice civile. (042U0262)')).toBe('Approvazione del testo del Codice civile.');
    expect(lawTitle('Legge (prova)')).toBe('Legge (prova)');
  });
});
