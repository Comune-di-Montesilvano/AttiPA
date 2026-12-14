import { describe, expect, it, vi } from 'vitest';
import type { ChecklistItem, ChecklistResponse, FonteVigente, IncaricoVigente, VigentiResponse } from '@attipa/shared-types';
import type { FontiService } from './fonti.service.js';
import { FONTI_MAX_CHARS, FONTI_TOOLS, vigentiForModel } from './fonti-tools.js';
import { FontiToolsService } from './fonti-tools.service.js';

const fonte = (over: Partial<FonteVigente> = {}): FonteVigente => ({
  key: 'bilancio_previsione',
  nome: 'Bilancio di previsione',
  area: 'bilancio',
  stato: 'presente',
  versione: { id: 'v1', organ: 'deliberazione del Consiglio comunale', number: '80', actDate: '2025-12-20', validFrom: '2026-01-10', validTo: null, periodFrom: 2026, periodTo: 2028 },
  citazione: 'deliberazione del Consiglio comunale n. 80 del 20/12/2025 di approvazione del bilancio di previsione 2026-2028',
  avvisi: [],
  ...over,
});

const incarico: IncaricoVigente = {
  id: 'a1', role: 'dirigente', roleLabel: null, person: 'Mario Rossi', orgUnitId: 'u1', interim: false, actType: 'decreto del Sindaco',
  actNumber: '7', actDate: '2025-01-02', validFrom: '2025-01-02', validTo: '2027-12-31', tiedToMandate: false, revokedOn: null, revokedByAct: null, notes: '',
  struttura: 'Opere pubbliche',
  citazione: "decreto del Sindaco n. 7 del 02/01/2025 di conferimento dell'incarico di dirigente del settore «Opere pubbliche» a Mario Rossi",
};

const voce = (over: Partial<ChecklistItem>): ChecklistItem => ({
  key: 'k', nome: 'Voce', area: 'bilancio', livello: 'obbligatorio', stato: 'presente', organo: '', sourceId: null, avvisi: [], dove: { ramo: '' }, ...over,
});

const vig = (over: Partial<VigentiResponse> = {}): VigentiResponse => ({ data: '2026-03-10', fonti: [fonte()], incarichi: [incarico], ...over });
const chk = (over: Partial<ChecklistResponse> = {}): ChecklistResponse => ({
  data: '2026-03-10',
  ente: { tipo: 'comune', nome: 'Comune di Prova', atUrl: null, fineMandato: null },
  items: [voce({ nome: 'PIAO', stato: 'mancante' }), voce({ nome: 'Statuto', stato: 'scaduta', area: 'statuto_regolamenti' }), voce({ nome: 'Variazioni', stato: 'facoltativa' })],
  avvisi: [],
  ...over,
});

describe('fonti_vigenti: definizione e formato', () => {
  it('definizione con data e area facoltative', () => {
    expect(FONTI_TOOLS.map((t) => t.name)).toEqual(['fonti_vigenti']);
    expect(FONTI_TOOLS[0]!.parameters.required).toEqual([]);
    expect(FONTI_TOOLS[0]!.parameters.properties.area!.enum).toContain('bilancio');
  });

  it('citazioni, incarichi e voci mancanti o scadute', () => {
    const body = JSON.parse(vigentiForModel(vig(), chk()));
    expect(body.data).toBe('2026-03-10');
    expect(body.fonti[0]).toEqual({
      nome: 'Bilancio di previsione',
      area: 'bilancio',
      stato: 'presente',
      citazione: fonte().citazione,
      vigente_dal: '2026-01-10',
      vigente_al: null,
    });
    expect(body.incarichi[0]).toEqual({ ruolo: 'dirigente', citazione: incarico.citazione, scadenza: '2027-12-31' });
    // minori: ruolo in italiano, non il codice
    const resp = JSON.parse(vigentiForModel(vig({ incarichi: [{ ...incarico, role: 'responsabile_servizio' }] }), chk()));
    expect(resp.incarichi[0].ruolo).toBe('responsabile');
    expect(body.mancanti).toEqual([
      { nome: 'PIAO', stato: 'mancante' },
      { nome: 'Statuto', stato: 'scaduta' },
    ]);
    expect(body.avvisi).toBeUndefined();
  });

  it('avvisi di continuità e avvisi generali riportati', () => {
    const body = JSON.parse(
      vigentiForModel(vig({ fonti: [fonte({ stato: 'continuita', avvisi: ['esercizio provvisorio'] })] }), chk({ avvisi: ["Impostare tipo e nome dell'ente"] })),
    );
    expect(body.fonti[0].avvisi).toEqual(['esercizio provvisorio']);
    expect(body.avvisi).toEqual(["Impostare tipo e nome dell'ente"]);
  });

  it('fonte con estremi ma senza testo: nelle fonti con la citazione, non ripetuta tra i mancanti', () => {
    const f = fonte({ key: 'regolamento_contributi', nome: 'Regolamento contributi', area: 'statuto_regolamenti', avvisi: ['testo non caricato'] });
    const c = chk({ items: [voce({ key: 'regolamento_contributi', nome: 'Regolamento contributi', stato: 'mancante', avvisi: ['testo non pubblicato'] })] });
    const body = JSON.parse(vigentiForModel(vig({ fonti: [f] }), c));
    expect(body.fonti[0]).toMatchObject({ nome: 'Regolamento contributi', citazione: f.citazione, avvisi: ['testo non caricato'] });
    expect(body.mancanti ?? []).toEqual([]);
  });

  it('revisione I-2: mancanti con avvisi e strutture scoperte; avvisi degli incarichi presenti al modello', () => {
    const c = chk({
      items: [
        voce({ nome: 'Dirigenti', stato: 'mancante', area: 'incarichi', avvisi: ['strutture senza titolare: Legale'], scoperte: [{ id: 'u2', code: '06', name: 'Legale', validFrom: '2024-01-01', validTo: null }] }),
        voce({ nome: 'Segretario generale', stato: 'presente', area: 'incarichi', avvisi: ['incarico di Anna Bianchi in scadenza il 30/04/2026'] }),
      ],
    });
    const body = JSON.parse(vigentiForModel(vig(), c));
    expect(body.mancanti).toEqual([{ nome: 'Dirigenti', stato: 'mancante', avvisi: ['strutture senza titolare: Legale'], strutture_scoperte: ['Legale'] }]);
    expect(body.avvisi).toEqual(['Segretario generale: incarico di Anna Bianchi in scadenza il 30/04/2026']);
  });

  it('revisione I-3: avvisi amministrativi esclusi, limite garantito anche con molte voci mancanti', () => {
    const c = chk({
      avvisi: Array.from({ length: 300 }, (_, i) => `Documento pubblicato non collegato a nessuna fonte: Regolamento comunale numero ${i} per la disciplina di qualcosa`),
      items: Array.from({ length: 400 }, (_, i) => voce({ nome: `Voce obbligatoria con un nome piuttosto lungo numero ${i}`, stato: 'mancante', avvisi: ['un avviso abbastanza lungo da pesare'] })),
    });
    const text = vigentiForModel(vig(), c);
    expect(text.length).toBeLessThanOrEqual(FONTI_MAX_CHARS);
    const body = JSON.parse(text);
    expect(JSON.stringify(body.avvisi ?? [])).not.toMatch(/non collegato/);
    expect(body.nota).toBeDefined();
  });

  it('revisione I-4: incarichi in ordine di importanza; con area già indicata la nota non rimanda ad area', () => {
    const inc = (role: IncaricoVigente['role'], i: number): IncaricoVigente => ({ ...incarico, id: `a${i}`, role, citazione: `${role} ${i} `.repeat(40) });
    const incarichi = [...Array.from({ length: 60 }, (_, i) => inc('dirigente', i)), inc('rpct', 99), inc('segretario', 98)];
    const body = JSON.parse(vigentiForModel(vig({ fonti: [], incarichi }), chk({ items: [] }), 'incarichi'));
    expect(body.incarichi.slice(0, 2).map((a: { ruolo: string }) => a.ruolo)).toEqual(['segretario generale', 'responsabile della prevenzione della corruzione e della trasparenza']);
    expect(body.incarichi.length).toBeLessThan(62);
    expect(body.nota).toBeDefined();
    expect(body.nota).not.toMatch(/parametro area/);
  });

  it('molte fonti: resta entro il limite e chiede di filtrare per area', () => {
    const fonti = Array.from({ length: 200 }, (_, i) => fonte({ key: `k${i}`, nome: `Fonte numero ${i}` }));
    const text = vigentiForModel(vig({ fonti }), chk());
    expect(text.length).toBeLessThanOrEqual(FONTI_MAX_CHARS);
    const body = JSON.parse(text);
    expect(body.fonti.length).toBeLessThan(200);
    expect(body.nota).toMatch(/area/);
  });
});

function tools() {
  const fonti = { perModello: vi.fn().mockResolvedValue({ vigenti: vig(), checklist: chk() }) };
  return { svc: new FontiToolsService(fonti as unknown as FontiService), fonti };
}

describe('FontiToolsService', () => {
  it('data italiana e area passate al servizio, passo registrato', async () => {
    const { svc, fonti } = tools();
    const out = await svc.run('fonti_vigenti', { data: '10/03/2026', area: 'bilancio' });
    // revisione I-5: un solo caricamento dei dati per fonti e mancanti
    expect(fonti.perModello).toHaveBeenCalledTimes(1);
    expect(fonti.perModello).toHaveBeenCalledWith('2026-03-10', 'bilancio');
    expect(out.step).toEqual({ tool: 'fonti_vigenti', params: { data: '2026-03-10', area: 'bilancio' }, rows: 2 });
    expect(JSON.parse(out.text).fonti).toHaveLength(1);
  });

  it('senza parametri: data di oggi decisa dal servizio', async () => {
    const { svc, fonti } = tools();
    await svc.run('fonti_vigenti', {});
    expect(fonti.perModello).toHaveBeenCalledWith(undefined, undefined);
  });

  it('mancanti filtrati per area', async () => {
    const { svc } = tools();
    const body = JSON.parse((await svc.run('fonti_vigenti', { area: 'bilancio' })).text);
    expect(body.mancanti).toEqual([{ nome: 'PIAO', stato: 'mancante' }]);
  });

  it.each([
    [{ area: 'urbanistica' }, 'area'],
    [{ data: '31/02/2026' }, 'data'],
  ])('parametri non validi → errore per il modello (%j)', async (args, word) => {
    const { svc, fonti } = tools();
    const out = await svc.run('fonti_vigenti', args);
    expect(JSON.parse(out.text).error).toMatch(word);
    expect(out.step.error).toMatch(word);
    expect(fonti.perModello).not.toHaveBeenCalled();
  });

  it('minori: area senza distinzione di maiuscole', async () => {
    const { svc, fonti } = tools();
    expect((await svc.run('fonti_vigenti', { area: 'Bilancio' })).step.error).toBeUndefined();
    expect(fonti.perModello).toHaveBeenCalledWith(undefined, 'bilancio');
  });

  it('minori: errore interno (DB) → messaggio generico, nessun dettaglio SQL al modello', async () => {
    const fonti = { perModello: vi.fn().mockRejectedValue(new Error('relation "sources" does not exist')) };
    const out = await new FontiToolsService(fonti as unknown as FontiService).run('fonti_vigenti', {});
    expect(out.text).not.toMatch(/relation/);
    expect(JSON.parse(out.text).error).toMatch(/non disponibili/);
  });

  it('nome sconosciuto → errore', async () => {
    const out = await tools().svc.run('fonti_altro', {});
    expect(JSON.parse(out.text)).toEqual({ error: 'strumento inesistente: fonti_altro' });
  });
});

describe('limite di fonti_vigenti', () => {
  it('proprio, non quello dei risultati Tinn', () => {
    expect(FONTI_MAX_CHARS).toBe(15_000);
  });
});
