import { describe, expect, it } from 'vitest';
import { ENTE_TIPI, LAW_AREAS } from '@attipa/shared-types';
import { LAW_CATALOG, catalogByUrn, catalogFor } from './law-catalog.js';

describe('LAW_CATALOG', () => {
  it('forma delle voci', () => {
    const keys = new Set<string>();
    const urns = new Set<string>();
    const areas = new Set(LAW_AREAS.map((a) => a.value));
    for (const e of LAW_CATALOG) {
      expect(e.key).toMatch(/^[a-z0-9-]{2,40}$/);
      expect(e.urn).toMatch(/^urn:nir:stato:[a-z.]+:\d{4}-\d{2}-\d{2};\d+[a-z-]*$/);
      expect(e.estremi).toMatch(/^(L\.|D\.Lgs\.|D\.L\.|D\.P\.R\.|R\.D\.|R\.D\.L\.|L\. cost\.) \d+\/\d{4}$/);
      // Numero e anno degli estremi coincidono con l'URN.
      const [, year, num] = /:(\d{4})-\d{2}-\d{2};(\d+)/.exec(e.urn)!;
      expect(e.estremi.endsWith(` ${num}/${year}`), e.key).toBe(true);
      expect(e.titolo.length).toBeGreaterThan(3);
      expect(e.titolo.length).toBeLessThanOrEqual(80);
      expect(e.aree.length).toBeGreaterThan(0);
      for (const a of e.aree) expect(areas.has(a), `${e.key}: ${a}`).toBe(true);
      expect(e.enti.length).toBeGreaterThan(0);
      for (const t of e.enti) expect(ENTE_TIPI).toContain(t);
      expect(keys.has(e.key), e.key).toBe(false);
      expect(urns.has(e.urn), e.urn).toBe(false);
      keys.add(e.key);
      urns.add(e.urn);
    }
  });

  it('le voci di base ci sono', () => {
    const k = new Set(LAW_CATALOG.map((e) => e.key));
    for (const key of [
      'tuel',
      'l-241-1990',
      'dlgs-36-2023',
      'dlgs-118-2011',
      'dlgs-165-2001',
      'dlgs-33-2013',
      'l-190-2012',
      'dlgs-82-2005',
      'dlgs-196-2003',
      'codice-civile',
      'l-56-2014',
      'dlgs-175-2016',
      'dpr-380-2001',
      'dlgs-152-2006',
      'dlgs-285-1992',
      'dpr-445-2000',
      'dlgs-81-2008',
      'dlgs-42-2004',
    ])
      expect(k.has(key), key).toBe(true);
  });

  it('ogni area ha almeno una voce; ogni tipo di ente ha il TUEL', () => {
    for (const a of LAW_AREAS) expect(LAW_CATALOG.some((e) => e.aree.includes(a.value)), a.value).toBe(true);
    for (const t of ENTE_TIPI) expect(catalogFor(t).some((e) => e.key === 'tuel'), t).toBe(true);
  });

  it('nessun atto abrogato noto né solo modificativo', () => {
    expect(LAW_CATALOG.find((e) => e.urn.endsWith('2016-04-18;50'))).toBeUndefined(); // D.Lgs. 50/2016 abrogato
    expect(LAW_CATALOG.find((e) => e.urn.endsWith('2024-12-31;209'))).toBeUndefined(); // correttivo del codice
  });

  it('catalogFor filtra per ente, catalogByUrn trova la voce', () => {
    expect(catalogFor('comune').every((e) => e.enti.includes('comune'))).toBe(true);
    expect(catalogFor('provincia').length).toBeLessThan(LAW_CATALOG.length);
    expect(catalogByUrn('urn:nir:stato:decreto.legislativo:2000-08-18;267')?.key).toBe('tuel');
    expect(catalogByUrn('URN:NIR:STATO:DECRETO.LEGISLATIVO:2000-08-18;267')?.key).toBe('tuel');
    expect(catalogByUrn('urn:nir:stato:legge:1900-01-01;1')).toBeUndefined();
  });
});
