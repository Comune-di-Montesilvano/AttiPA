import { describe, expect, it } from 'vitest';
import type { EnteSettings } from '@attipa/shared-types';
import { buildChecklist, buildVigenti, TESTO_NON_CARICATO, type ChecklistInput, type SourceRow, type VersionRow } from './checklist.js';

const comune: EnteSettings = { tipo: 'comune', nome: 'Comune di Prova', atUrl: 'https://prova.example/at', fineMandato: null };
const input = (over: Partial<ChecklistInput> = {}): ChecklistInput => ({
  ente: comune,
  facts: { popolazione: 12000, dipendenti: 120 },
  sources: [],
  versions: [],
  appointments: [],
  units: [],
  documentsPublished: new Set(),
  publishedUnlinked: [],
  ...over,
});
const src = (catalogKey: string, over: Partial<SourceRow> = {}): SourceRow => ({
  id: `s-${catalogKey}`,
  catalogKey,
  name: catalogKey,
  area: 'bilancio',
  validity: 'continua',
  textRequired: false,
  notApplicableReason: null,
  atUrl: null,
  documentId: null,
  ...over,
});
const ver = (sourceId: string, over: Partial<VersionRow>): VersionRow => ({
  id: `v-${sourceId}-${over.validFrom}`,
  sourceId,
  periodFrom: null,
  periodTo: null,
  organ: 'deliberazione del Consiglio comunale',
  number: '1',
  actDate: '2024-01-01',
  validFrom: '2024-01-01',
  validTo: null,
  atUrl: null,
  documentVersionId: null,
  ...over,
});
const item = (r: ReturnType<typeof buildChecklist>, key: string) => r.items.find((i) => i.key === key);
const D = '2026-03-10';

describe('buildChecklist: dove cercarlo e testo da leggere', () => {
  const RAMO = 'Disposizioni generali › Atti generali';
  const rami = { [RAMO]: 'https://prova.example/at/atti-generali' };

  it('senza fonte: link del ramo impostato per l’ente, poi la home', () => {
    expect(item(buildChecklist(input({ ente: { ...comune, atRami: rami } }), D), 'statuto')?.dove).toEqual({ ramo: RAMO, url: rami[RAMO] });
    expect(item(buildChecklist(input({ ente: { ...comune, atRami: {} } }), D), 'statuto')?.dove.url).toBe('https://prova.example/at');
    expect(item(buildChecklist(input({ ente: { ...comune, atUrl: null } }), D), 'statuto')?.dove).toEqual({ ramo: RAMO });
  });

  it('link della versione in vigore, altrimenti dell’ultima con link, prima del ramo', () => {
    const s = src('statuto');
    const vecchia = ver(s.id, { validFrom: '2010-01-01', validTo: '2019-12-31', atUrl: 'https://prova.example/at/statuto-2010' });
    const vigente = ver(s.id, { validFrom: '2020-01-01', atUrl: 'https://prova.example/at/statuto-2020' });
    const ente = { ...comune, atRami: rami };
    expect(item(buildChecklist(input({ ente, sources: [s], versions: [vecchia, vigente] }), D), 'statuto')?.dove.url).toBe(vigente.atUrl);
    const senza = { ...vigente, atUrl: null };
    expect(item(buildChecklist(input({ ente, sources: [s], versions: [vecchia, senza] }), D), 'statuto')?.dove.url).toBe(vecchia.atUrl);
    // Fonte senza versione vigente alla data (solo una futura): link della versione futura.
    const futura = ver(s.id, { validFrom: '2027-01-01', atUrl: 'https://prova.example/at/statuto-2027' });
    expect(item(buildChecklist(input({ ente, sources: [s], versions: [futura] }), D), 'statuto')?.dove.url).toBe(futura.atUrl);
  });

  it('link messo sulla fonte: prevale su versioni e ramo, anche senza versioni e per gli incarichi', () => {
    const s = src('statuto', { atUrl: 'https://prova.example/at/scelto' });
    const v = ver(s.id, { validFrom: '2020-01-01', atUrl: 'https://prova.example/at/statuto-2020' });
    const ente = { ...comune, atRami: rami };
    expect(item(buildChecklist(input({ ente, sources: [s], versions: [v] }), D), 'statuto')?.dove.url).toBe(s.atUrl);
    expect(item(buildChecklist(input({ ente, sources: [s] }), D), 'statuto')?.dove).toEqual({ ramo: RAMO, url: s.atUrl, fonte: s.atUrl });
    const seg = src('segretario', { area: 'incarichi', validity: 'incarico', atUrl: 'https://prova.example/at/segretario' });
    expect(item(buildChecklist(input({ ente, sources: [seg] }), D), 'segretario')?.dove.url).toBe(seg.atUrl);
    const na = src('regolamento_polizia_locale', { notApplicableReason: 'nessun corpo', atUrl: 'https://prova.example/at/pl' });
    expect(item(buildChecklist(input({ ente, sources: [na] }), D), 'regolamento_polizia_locale')?.dove.url).toBe(na.atUrl);
  });

  it('testo da leggere: solo la versione in vigore con testo pubblicato', () => {
    const s = src('statuto', { textRequired: true, documentId: 'doc' });
    const v = ver(s.id, { validFrom: '2020-01-01', documentVersionId: 'dv-pub' });
    const r = buildChecklist(input({ sources: [s], versions: [v], documentsPublished: new Set(['dv-pub']) }), D);
    expect(item(r, 'statuto')?.testoId).toBe('dv-pub');
    const bozza = buildChecklist(input({ sources: [s], versions: [v] }), D);
    expect(item(bozza, 'statuto')?.testoId).toBeUndefined();
    // Fonte senza obbligo di testo ma con testo pubblicato collegato: leggibile anche lei.
    const libera = src('statuto', { textRequired: false });
    const r2 = buildChecklist(input({ sources: [libera], versions: [{ ...v, sourceId: libera.id }], documentsPublished: new Set(['dv-pub']) }), D);
    expect(item(r2, 'statuto')?.testoId).toBe('dv-pub');
  });
});

describe('buildChecklist', () => {
  it('ente non configurato: solo un avviso', () => {
    expect(buildChecklist(input({ ente: null }), D)).toEqual({ items: [], avvisi: ["Impostare tipo e nome dell'ente"] });
  });

  it('comune di 12.000 abitanti senza fonti', () => {
    const r = buildChecklist(input(), D);
    for (const k of ['bilancio_previsione', 'dup', 'peg', 'piao', 'statuto', 'regolamento_edilizio']) expect(item(r, k)?.stato, k).toBe('mancante');
    expect(item(r, 'piano_strategico_metropolitano')).toBeUndefined();
    expect(item(r, 'variazione_bilancio')?.stato).toBe('facoltativa');
    expect(item(r, 'statuto')?.dove).toEqual({ ramo: 'Disposizioni generali › Atti generali', url: 'https://prova.example/at' });
  });

  it('provincia: voci comunali e metropolitane assenti, organo PIAO da verificare', () => {
    const r = buildChecklist(input({ ente: { ...comune, tipo: 'provincia' } }), D);
    expect(item(r, 'regolamento_edilizio')).toBeUndefined();
    expect(item(r, 'piano_strategico_metropolitano')).toBeUndefined();
    expect(item(r, 'piao')!.organo).toMatch(/decreto del Presidente/);
    expect(item(r, 'piao')!.daVerificare).toBeTruthy();
  });

  it('revisione I-1: voce incarico non obbligatoria senza titolare → facoltativa, non mancante', () => {
    expect(item(buildChecklist(input(), D), 'incarico_eq')!.stato).toBe('facoltativa');
    expect(item(buildChecklist(input({ ente: { ...comune, tipo: 'unione_comuni' } }), D), 'segretario')!.stato).toBe('facoltativa');
    expect(item(buildChecklist(input(), D), 'segretario')!.stato).toBe('mancante');
  });

  it('non applicabile con motivo', () => {
    const r = buildChecklist(input({ sources: [src('regolamento_polizia_locale', { notApplicableReason: 'nessun corpo di polizia locale' })] }), D);
    expect(item(r, 'regolamento_polizia_locale')).toMatchObject({ stato: 'non_applicabile', avvisi: ['nessun corpo di polizia locale'] });
  });

  it('testo in bozza: mancante con avviso', () => {
    const s = src('statuto', { textRequired: true, documentId: 'doc' });
    const v = ver(s.id, { validFrom: '2020-01-01', documentVersionId: 'dv-bozza' });
    const r = buildChecklist(input({ sources: [s], versions: [v] }), D);
    expect(item(r, 'statuto')!.stato).toBe('mancante');
    expect(item(r, 'statuto')!.avvisi.join(' ')).toMatch(/testo non pubblicato/);
    const ok = buildChecklist(input({ sources: [s], versions: [v], documentsPublished: new Set(['dv-bozza']) }), D);
    expect(item(ok, 'statuto')!.stato).toBe('presente');
  });

  it('cambio di tipo: fonte caricata per voce non più prevista resta, fuori catalogo', () => {
    const s = src('regolamento_edilizio');
    const r = buildChecklist(input({ ente: { ...comune, tipo: 'provincia' }, sources: [s], versions: [ver(s.id, { validFrom: '2020-01-01' })] }), D);
    expect(item(r, 'regolamento_edilizio')).toMatchObject({ fuoriCatalogo: true, stato: 'presente' });
  });

  it('bilancio solo del triennio precedente: continuità con esercizio provvisorio', () => {
    const s = src('bilancio_previsione', { validity: 'periodo' });
    const r = buildChecklist(input({ sources: [s], versions: [ver(s.id, { validFrom: '2025-01-20', periodFrom: 2025, periodTo: 2027 })] }), D);
    expect(item(r, 'bilancio_previsione')!.stato).toBe('continuita');
    expect(item(r, 'bilancio_previsione')!.avvisi.join(' ')).toMatch(/esercizio provvisorio/);
  });

  it('avvisi: regolamenti non collegati, incarichi in scadenza, mandato concluso', () => {
    const units = [{ id: 'u1', code: '01', name: 'Servizi generali', validFrom: '2024-01-01', validTo: null }];
    const base = { roleLabel: null, interim: false, actType: 'decreto del Sindaco', actNumber: '4', actDate: '2025-01-01', revokedOn: null, revokedByAct: null, notes: '' };
    const appointments = [
      { ...base, id: 'a1', role: 'dirigente' as const, person: 'Mario Rossi', orgUnitId: 'u1', validFrom: '2025-01-01', validTo: '2026-04-30', tiedToMandate: false },
      { ...base, id: 'a2', role: 'segretario' as const, person: 'Anna Bianchi', orgUnitId: null, validFrom: '2024-01-01', validTo: null, tiedToMandate: true },
    ];
    const r = buildChecklist(
      input({ ente: { ...comune, fineMandato: '2026-01-31' }, units, appointments, publishedUnlinked: [{ id: 'd1', title: 'Regolamento dei mercati' }] }),
      D,
    );
    expect(r.avvisi.join(' ')).toMatch(/Regolamento dei mercati/);
    expect(item(r, 'incarico_dirigente')!.stato).toBe('presente');
    expect(item(r, 'incarico_dirigente')!.avvisi.join(' ')).toMatch(/Mario Rossi.*30\/04\/2026/);
    expect(item(r, 'segretario')!.avvisi.join(' ')).toMatch(/mandato.*31\/01\/2026/);
  });
});

describe('minori rimandati', () => {
  it('«testo non pubblicato» solo per la versione che sarebbe vigente, non per quelle sostituite', () => {
    const s = src('statuto', { textRequired: true, documentId: 'doc' });
    const old = ver(s.id, { validFrom: '2018-01-01', validTo: '2019-12-31', documentVersionId: 'dv-old' });
    const cur = ver(s.id, { validFrom: '2020-01-01', documentVersionId: 'dv-cur' });
    const r = buildChecklist(input({ sources: [s], versions: [old, cur], documentsPublished: new Set(['dv-cur']) }), D);
    expect(item(r, 'statuto')!.stato).toBe('presente');
    expect(item(r, 'statuto')!.avvisi.join(' ')).not.toMatch(/testo non pubblicato/);
  });

  it('revisione: la versione pubblicata di un periodo successivo non nasconde il testo mancante del periodo in corso', () => {
    const s = src('bilancio_previsione', { validity: 'periodo', textRequired: true, documentId: 'doc' });
    const b26 = ver(s.id, { validFrom: '2026-01-01', periodFrom: 2026, periodTo: 2028, documentVersionId: 'dv26' });
    const b27 = ver(s.id, { validFrom: '2026-12-20', periodFrom: 2027, periodTo: 2029, documentVersionId: 'dv27' });
    const r = buildChecklist(input({ sources: [s], versions: [b26, b27], documentsPublished: new Set(['dv27']) }), '2026-12-28');
    expect(item(r, 'bilancio_previsione')!.avvisi.join(' ')).toMatch(/testo non pubblicato/);
  });

  it('continuità: «termine superato» solo dopo la scadenza della voce', () => {
    const s = src('piao', { validity: 'periodo', area: 'performance' });
    const v = ver(s.id, { validFrom: '2025-01-30', periodFrom: 2025, periodTo: 2027 });
    const before = buildChecklist(input({ sources: [s], versions: [v] }), '2026-01-15');
    expect(item(before, 'piao')!.stato).toBe('continuita');
    expect(item(before, 'piao')!.avvisi.join(' ')).not.toMatch(/termine superato/);
    const after = buildChecklist(input({ sources: [s], versions: [v] }), '2026-03-10');
    expect(item(after, 'piao')!.avvisi.join(' ')).toMatch(/termine superato il 31\/01\/2026/);
  });

  it('fonte con voce di catalogo non più esistente: resta visibile, fuori catalogo', () => {
    const s = src('voce_rimossa', { name: 'Voce rimossa', validity: 'continua' });
    const r = buildChecklist(input({ sources: [s], versions: [ver(s.id, { validFrom: '2020-01-01' })] }), D);
    expect(item(r, 'voce_rimossa')).toMatchObject({ fuoriCatalogo: true, stato: 'presente', nome: 'Voce rimossa' });
  });
});

describe('buildVigenti: versione senza testo pubblicato', () => {
  it('estremi al modello con avviso; la checklist resta «mancante»', () => {
    const s = src('statuto', { textRequired: true, documentId: 'doc' });
    const v = ver(s.id, { number: '13', actDate: '2020-01-01', validFrom: '2020-01-01', documentVersionId: 'dv-bozza' });
    const r = buildVigenti(input({ sources: [s], versions: [v] }), D);
    expect(r.fonti).toHaveLength(1);
    expect(r.fonti[0]).toMatchObject({ key: 'statuto', stato: 'presente' });
    expect(r.fonti[0]!.citazione).toMatch(/n\. 13 del 01\/01\/2020/);
    expect(r.fonti[0]!.avvisi).toContain(TESTO_NON_CARICATO);
    expect(r.fonti[0]!.avvisi.join(' ')).not.toMatch(/testo non pubblicato/);
    expect(item(buildChecklist(input({ sources: [s], versions: [v] }), D), 'statuto')!.stato).toBe('mancante');
  });

  it("alla data dell'atto: versione sostituita senza testo, poi la nuova con testo", () => {
    const s = src('statuto', { textRequired: true, documentId: 'doc' });
    const old = ver(s.id, { id: 'a', number: '131', actDate: '2011-11-11', validFrom: '2011-11-11', validTo: '2012-02-28' });
    const cur = ver(s.id, { id: 'b', number: '14', actDate: '2012-02-29', validFrom: '2012-02-29', documentVersionId: 'dv14' });
    const inp = input({ sources: [s], versions: [old, cur], documentsPublished: new Set(['dv14']) });
    const prima = buildVigenti(inp, '2012-01-15').fonti[0]!;
    expect(prima.versione.number).toBe('131');
    expect(prima.avvisi).toContain(TESTO_NON_CARICATO);
    const dopo = buildVigenti(inp, D).fonti[0]!;
    expect(dopo.versione.number).toBe('14');
    expect(dopo.avvisi).not.toContain(TESTO_NON_CARICATO);
  });

  it('nessuna versione alla data: resta fuori dalle fonti', () => {
    const s = src('statuto', { textRequired: true });
    const v = ver(s.id, { validFrom: '2030-01-01' });
    expect(buildVigenti(input({ sources: [s], versions: [v] }), D).fonti).toEqual([]);
  });
});

describe('buildVigenti', () => {
  it('citazione compilata e incarichi attivi', () => {
    const s = src('bilancio_previsione', { validity: 'periodo' });
    const units = [{ id: 'u1', code: '05', name: 'Opere pubbliche', validFrom: '2024-01-01', validTo: null }];
    const a = {
      id: 'a1', role: 'dirigente' as const, roleLabel: null, person: 'Mario Rossi', orgUnitId: 'u1', interim: false, actType: 'decreto del Sindaco',
      actNumber: '7', actDate: '2025-01-02', validFrom: '2025-01-02', validTo: null, tiedToMandate: false, revokedOn: null, revokedByAct: null, notes: '',
    };
    const r = buildVigenti(input({ sources: [s], versions: [ver(s.id, { number: '80', actDate: '2024-12-20', validFrom: '2025-01-20', periodFrom: 2025, periodTo: 2027 })], units, appointments: [a] }), D);
    expect(r.fonti[0]).toMatchObject({ key: 'bilancio_previsione', stato: 'continuita' });
    expect(r.fonti[0]!.citazione).toBe('deliberazione del Consiglio comunale n. 80 del 20/12/2024 di approvazione del bilancio di previsione 2025-2027');
    expect(r.incarichi[0]!.citazione).toBe("decreto del Sindaco n. 7 del 02/01/2025 di conferimento dell'incarico di dirigente del settore «Opere pubbliche» a Mario Rossi");
  });

  it("versione che modifica un'altra: citazione dall'atto di approvazione con le modifiche in ordine", () => {
    const s = src('piao', { validity: 'periodo', area: 'performance' });
    const g = 'deliberazione della Giunta comunale';
    const p = { periodFrom: 2026, periodTo: 2028, organ: g };
    const versions = [
      ver(s.id, { ...p, id: 'a', number: '143', actDate: '2026-01-18', validFrom: '2026-01-18' }),
      ver(s.id, { ...p, id: 'b', number: '243', actDate: '2026-02-01', validFrom: '2026-02-01', replacesId: 'a' }),
      ver(s.id, { ...p, id: 'c', number: '293', actDate: '2026-03-01', validFrom: '2026-03-01', replacesId: 'b' }),
    ];
    const f = buildVigenti(input({ sources: [s], versions }), D).fonti[0]!;
    expect(f.versione.number).toBe('293');
    expect(f.citazione).toBe(
      `${g} n. 143 del 18/01/2026 di approvazione del Piano integrato di attività e organizzazione 2026-2028, ` +
        `e successive modifiche approvate con ${g} n. 243 del 01/02/2026 e n. 293 del 01/03/2026`,
    );
  });

  it('modifiche di organi diversi e statuto: organo per ogni atto, niente doppio «successive modificazioni»', () => {
    const s = src('statuto', { area: 'organizzazione' });
    const versions = [
      ver(s.id, { id: 'a', number: '13', actDate: '2025-03-20', validFrom: '2025-03-20', validTo: '2026-01-31' }),
      ver(s.id, { id: 'b', number: '4', actDate: '2026-02-01', validFrom: '2026-02-01', replacesId: 'a', organ: 'deliberazione del Commissario straordinario' }),
    ];
    expect(buildVigenti(input({ sources: [s], versions }), D).fonti[0]!.citazione).toBe(
      'Statuto approvato con deliberazione del Consiglio comunale n. 13 del 20/03/2025, ' +
        'e successive modifiche approvate con deliberazione del Commissario straordinario n. 4 del 01/02/2026',
    );
  });

  it('piano collegato al periodo precedente: la catena si ferma al periodo della versione vigente', () => {
    const s = src('piao', { validity: 'periodo', area: 'performance' });
    const g = 'deliberazione della Giunta comunale';
    const versions = [
      ver(s.id, { id: 'a', organ: g, number: '50', actDate: '2025-03-01', validFrom: '2025-03-01', periodFrom: 2025, periodTo: 2027 }),
      ver(s.id, { id: 'b', organ: g, number: '20', actDate: '2026-01-20', validFrom: '2026-01-20', periodFrom: 2026, periodTo: 2028, replacesId: 'a' }),
    ];
    expect(buildVigenti(input({ sources: [s], versions }), D).fonti[0]!.citazione).toBe(
      `${g} n. 20 del 20/01/2026 di approvazione del Piano integrato di attività e organizzazione 2026-2028`,
    );
  });

  it('atto annuale che sostituisce un altro: citato da solo, non come modifica', () => {
    const s = src('rendiconto', { validity: 'atto_annuale', area: 'bilancio' });
    const versions = [
      ver(s.id, { id: 'a', number: '10', actDate: '2025-04-28', validFrom: '2025-04-28', periodFrom: 2024 }),
      ver(s.id, { id: 'b', number: '30', actDate: '2025-06-10', validFrom: '2025-06-10', periodFrom: 2024, replacesId: 'a' }),
    ];
    const f = buildVigenti(input({ sources: [s], versions }), '2025-07-01').fonti[0]!;
    expect(f.citazione).toContain('n. 30 del 10/06/2025');
    expect(f.citazione).not.toMatch(/n\. 10|successive modifiche/);
  });

  it('collegamento a una versione successiva (dati invertiti): ignorato', () => {
    const s = src('regolamento_contabilita', { area: 'organizzazione' });
    const versions = [
      ver(s.id, { id: 'a', number: '73', validFrom: '2022-11-28', replacesId: 'b' }),
      ver(s.id, { id: 'b', number: '99', actDate: '2026-05-01', validFrom: '2026-05-01' }),
    ];
    expect(buildVigenti(input({ sources: [s], versions }), D).fonti[0]!.citazione).toBe(
      'Regolamento di contabilità approvato con deliberazione del Consiglio comunale n. 73 del 01/01/2024',
    );
  });

  it('nuova versione senza «sostituisce» e catena circolare: solo la versione vigente', () => {
    const s = src('regolamento_contabilita', { area: 'organizzazione' });
    const nuova = [ver(s.id, { id: 'a', number: '73', validFrom: '2022-11-28', validTo: '2026-01-31' }), ver(s.id, { id: 'b', number: '12', actDate: '2026-02-01', validFrom: '2026-02-01' })];
    expect(buildVigenti(input({ sources: [s], versions: nuova }), D).fonti[0]!.citazione).toBe(
      'Regolamento di contabilità approvato con deliberazione del Consiglio comunale n. 12 del 01/02/2026',
    );
    const giro = [
      ver(s.id, { id: 'a', number: '73', validFrom: '2022-11-28', validTo: '2026-01-31', replacesId: 'b' }),
      ver(s.id, { id: 'b', number: '12', actDate: '2026-02-01', validFrom: '2026-02-01', replacesId: 'a' }),
    ];
    expect(buildVigenti(input({ sources: [s], versions: giro }), D).fonti[0]!.citazione).toBe(
      'Regolamento di contabilità approvato con deliberazione del Consiglio comunale n. 73 del 01/01/2024, ' +
        'e successive modifiche approvate con deliberazione del Consiglio comunale n. 12 del 01/02/2026',
    );
  });
});
