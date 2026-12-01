import { describe, expect, it } from 'vitest';
import { LAW_AREAS, type CatalogLaw, type CatalogLawStatus } from '@attipa/shared-types';
import { groupByArea, statusColor, statusLabel } from '../src/catalog-format';

const voce = (key: string, aree: CatalogLaw['aree'], stato: CatalogLawStatus = 'presente'): CatalogLaw => ({
  key,
  estremi: 'L. 1/2000',
  titolo: key,
  aree,
  urn: `urn:${key}`,
  stato,
  errore: null,
  documentId: null,
});

describe('statusLabel / statusColor', () => {
  it('ogni stato ha etichetta italiana e colore', () => {
    const stati: CatalogLawStatus[] = ['presente', 'in_coda', 'in_corso', 'errore', 'mancante', 'abrogata', 'archiviata'];
    expect(stati.map(statusLabel)).toEqual(['Presente', 'In coda', 'In download', 'Errore', 'Da scaricare', 'Abrogata', 'Archiviata']);
    for (const s of stati) expect(statusColor(s)).toMatch(/^[a-z]+$/);
    expect(statusColor('errore')).toBe('red');
    expect(statusColor('presente')).toBe('green');
  });
});

describe('groupByArea', () => {
  it("ordine di LAW_AREAS, voci multi-area ripetute, aree vuote omesse", () => {
    const g = groupByArea([voce('cad', ['digitale']), voce('tuel', ['ordinamento', 'contabilita']), voce('delrio', ['ordinamento'])]);
    expect(g.map((x) => x.area)).toEqual(['ordinamento', 'contabilita', 'digitale']);
    expect(g[0]!.label).toBe(LAW_AREAS[0]!.label);
    expect(g[0]!.voci.map((v) => v.key)).toEqual(['tuel', 'delrio']);
    expect(g[1]!.voci.map((v) => v.key)).toEqual(['tuel']);
  });
});
