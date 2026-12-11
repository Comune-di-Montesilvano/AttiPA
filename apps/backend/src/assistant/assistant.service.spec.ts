import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { LlmService } from '../llm/llm.service.js';
import { LlmAbortedError, LlmError, type ChatRequest, type ChatResult } from '../llm/llm.types.js';
import type { TinnService } from '../tinn/tinn.service.js';
import { TinnToolsService } from '../tools/tinn-tools.service.js';
import { ToolsService } from '../tools/tools.service.js';
import { NormeToolsService } from '../norme/norme-tools.service.js';
import type { LawQueueService } from '../norme/law-queue.service.js';
import type { NormeService } from '../norme/norme.service.js';
import { FontiToolsService } from '../fonti/fonti-tools.service.js';
import type { FontiService } from '../fonti/fonti.service.js';
import { DEFAULT_CONTEXT_PROFILE } from '@attipa/shared-types';
import type { ContextSettingsService } from '../tools/context-settings.service.js';
import type { AssistantMessage } from '@attipa/shared-types';
import { INTERRUPTED, AssistantService as Svc, compressHistory, needsReasoning, trimToolResults, unknownToolError, askOperatorReply } from './assistant.service.js';
import { attachmentLines, interviewLines, systemPrompt } from './assistant.prompt.js';
import { cleanTitle, fallbackTitle } from './conversations.service.js';
import type { ConversationsService } from './conversations.service.js';
import type { DocumentsService } from './documents.service.js';
import type { RunsService } from './runs.service.js';
import type { DataSource } from 'typeorm';

/** Servizio con i veri ToolsService/TinnToolsService/NormeToolsService sopra servizi finti. */
class AssistantService extends Svc {
  constructor(llm: LlmService, tinn: TinnService, norme: Partial<NormeService> = {}) {
    super(
      llm,
      new ToolsService(new TinnToolsService(tinn), new NormeToolsService(norme as NormeService, {} as LawQueueService), new FontiToolsService({} as FontiService)),
      { profile: () => Promise.resolve(DEFAULT_CONTEXT_PROFILE) } as unknown as ContextSettingsService,
      {} as ConversationsService,
      {} as DocumentsService,
      {} as RunsService,
      {} as DataSource,
    );
  }
}

const queries = [{ name: 'storia_capitolo', description: 'Storia', params: [{ name: 'CAPITOLO', type: 'number' as const }] }];

/** Modello finto: risponde in sequenza con i risultati dati e registra le richieste. */
function fakeLlm(results: ChatResult[], maxSteps = 6, thinking: 'auto' | 'off' | 'server' = 'auto') {
  const requests: ChatRequest[] = [];
  const chat = vi.fn(async (req: ChatRequest) => {
    requests.push(structuredClone(req));
    const next = results.shift();
    if (!next) throw new Error('nessuna risposta preparata');
    return next;
  });
  return { llm: { chat, maxSteps, thinking } as unknown as LlmService, requests, chat };
}

function fakeTinn(overrides: Partial<Record<keyof TinnService, unknown>> = {}) {
  return {
    listQueries: vi.fn().mockResolvedValue(queries),
    info: vi.fn().mockResolvedValue({ backupDate: '2026-11-27T04:01:53', restoredAt: '2026-11-27T06:08:56' }),
    runQuery: vi.fn().mockResolvedValue({ columns: ['ANNO', 'ASSESTATO'], rows: [[2026, 1500.5]], truncated: false }),
    ...overrides,
  } as unknown as TinnService & { runQuery: ReturnType<typeof vi.fn>; info: ReturnType<typeof vi.fn> };
}

const ask = [{ role: 'user' as const, content: 'storia del capitolo 10565' }];
const now = new Date('2026-11-27T10:00:00Z');
const text = (content: string): ChatResult => ({ content, toolCalls: [] });
const call = (name: string, args: Record<string, unknown>, id = 'c1'): ChatResult => ({ content: '', toolCalls: [{ id, name, arguments: args }] });

describe('AssistantService', () => {
  it('prompt: capitolo di una spesa con tinn_cerca_capitoli, settore chiesto prima', async () => {
    const { llm, requests } = fakeLlm([text('ok')]);
    await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now);
    const system = requests[0]!.messages[0]!.content;
    expect(system).toContain('tinn_cerca_capitoli');
    expect(system).toContain('Oggetto proprio di un settore (piattaforma di');
    expect(system).toContain('cerca lì senza chiedere');
    expect(system).toContain('e settore non detto: prima chiamata chiedi_operatore');
    expect(system).toContain('nessuna ricerca prima; non elencare codici o nomi dei settori');
    const askTool = requests[0]!.tools!.find((t) => t.name === 'chiedi_operatore')!;
    expect(JSON.stringify(askTool.parameters)).toContain('cifre, vincoli, note_ente citate');
  });

  it('prompt: richiesta con più letture o troppi candidati → domanda subito, niente supposizioni', async () => {
    const { llm, requests } = fakeLlm([text('ok')]);
    await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now);
    const system = requests[0]!.messages[0]!.content;
    expect(system).toContain('più letture possibili');
    expect(system).toContain('fermati e chiedi');
    expect(system).toContain('mai «presumo»');
    expect(system).toContain('più capitoli ugualmente pertinenti: chiedi');
  });

  it('risposta diretta: prompt di sistema con la data, strumenti Tinn offerti', async () => {
    const { llm, requests } = fakeLlm([text('Ciao')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now);
    // Una chiamata; token null: il finto modello non li dichiara.
    const call = { durataMs: expect.any(Number), promptTokens: null, completionTokens: null, reasoningTokens: null, fine: null };
    expect(res).toEqual({ reply: 'Ciao', steps: [], modifiche: [], uso: [call] });
    expect(requests[0]!.messages[0]).toMatchObject({ role: 'system', content: expect.stringContaining('27/11/2026') });
    expect(requests[0]!.messages[1]).toEqual(ask[0]);
    expect(requests[0]!.tools!.map((t) => t.name)).toEqual(['tinn_info', 'tinn_storia_capitolo', 'norme_cerca', 'norme_articolo', 'norme_indice', 'norme_elenco', 'normattiva_scarica', 'fonti_vigenti', 'chiedi_operatore']);
    expect(requests[0]!.messages[0]).toMatchObject({ content: expect.stringContaining('estremi e articolo') });
    expect(requests[0]!.messages[0]).toMatchObject({ content: expect.stringMatching(/PREMESSE[^]*fonti_vigenti/) });
    expect(requests[0]!.messages[0]).toMatchObject({ content: expect.stringContaining('Fonte mancante') });
    expect(requests[0]!.messages[0]).toMatchObject({ content: expect.stringContaining('Estremi di approvazione') });
    expect(requests[0]!.messages[0]).toMatchObject({ content: expect.stringContaining('Gazzetta Ufficiale') });
  });

  it('strumento norme: ricerca eseguita, risultato al modello', async () => {
    const search = vi.fn().mockResolvedValue({ hits: [], excluded: { allegato: 0, transitorie: 0 }, alsoIn: [] });
    const { llm, requests } = fakeLlm([call('norme_cerca', { domanda: 'incentivi tecnici' }), text('bozza'), text('Nessuna norma trovata.')]);
    const res = await new AssistantService(llm, fakeTinn(), { search }).chat(ask, 'u', now);
    expect(search).toHaveBeenCalledWith('incentivi tecnici', { limit: 5, perDocument: 2, meaningOnly: 2, scopes: ['corpo'] });
    expect(res.steps).toEqual([{ tool: 'norme_cerca', params: { domanda: 'incentivi tecnici' }, rows: 0 }]);
    expect(JSON.parse((requests[1]!.messages.at(-1) as { content: string }).content)).toMatchObject({ risultati: [] });
  });

  it('ciclo strumenti: query eseguita con parametri convertiti, risultato restituito al modello', async () => {
    const { llm, requests } = fakeLlm([call('tinn_storia_capitolo', { CAPITOLO: '10565' }), text('Assestato 1.500,50 €')]);
    const tinn = fakeTinn();
    const res = await new AssistantService(llm, tinn).chat(ask, 'mrossi', now);
    expect(tinn.runQuery).toHaveBeenCalledWith('storia_capitolo', { CAPITOLO: 10565 }, 500);
    expect(res).toMatchObject({ reply: 'Assestato 1.500,50 €', steps: [{ tool: 'tinn_storia_capitolo', params: { CAPITOLO: 10565 }, rows: 1, truncated: false }], modifiche: [] });
    expect(res.uso).toHaveLength(2);
    const second = requests[1]!.messages;
    expect(second.at(-2)).toMatchObject({ role: 'assistant', toolCalls: [{ id: 'c1', name: 'tinn_storia_capitolo' }] });
    expect(second.at(-1)).toMatchObject({ role: 'tool', toolCallId: 'c1' });
    expect(JSON.parse((second.at(-1) as { content: string }).content)).toMatchObject({ columns: ['ANNO', 'ASSESTATO'], rows: [[2026, 1500.5]] });
  });

  it('tinn_info e più strumenti nello stesso turno', async () => {
    const both: ChatResult = {
      content: '',
      toolCalls: [
        { id: 'a', name: 'tinn_info', arguments: {} },
        { id: 'b', name: 'tinn_storia_capitolo', arguments: { CAPITOLO: 1 } },
      ],
    };
    const { llm, requests } = fakeLlm([both, text('fatto')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'u', now);
    expect(res.steps.map((s) => s.tool)).toEqual(['tinn_info', 'tinn_storia_capitolo']);
    expect(requests[1]!.messages.filter((m) => m.role === 'tool')).toHaveLength(2);
  });

  it('chiedi_operatore: chiude il giro con le domande, gli altri strumenti dello stesso passo non partono', async () => {
    const tinn = fakeTinn();
    const ask2: ChatResult = {
      content: '',
      toolCalls: [
        { id: 'a', name: 'chiedi_operatore', arguments: { verificato: 'Capitolo 10658/0: disponibile 3.820,70 €.', domande: ['Anno della spesa: 2026 o 2027?', 'Settore competente?'] } },
        { id: 'b', name: 'tinn_storia_capitolo', arguments: { CAPITOLO: 10658 } },
      ],
    };
    const { llm, requests } = fakeLlm([ask2, text('non deve arrivare')]);
    const res = await new AssistantService(llm, tinn).chat(ask, 'u', now);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.tools!.map((t) => t.name)).toContain('chiedi_operatore');
    expect(tinn.runQuery).not.toHaveBeenCalled();
    expect(res.reply).toBe("Capitolo 10658/0: disponibile 3.820,70 €.\n\n**Prima di proseguire:**\n1. Anno della spesa: 2026 o 2027?\n2. Settore competente?");
    expect(res.steps.map((s) => s.tool)).toEqual(['chiedi_operatore']);
  });

  it('chiedi_operatore: domanda unica come testo, senza verificato', () => {
    expect(askOperatorReply({ domande: 'Anno della spesa?' })).toBe("**Prima di proseguire:**\n1. Anno della spesa?");
  });

  it('prompt: più letture → chiedi_operatore come prima chiamata', async () => {
    const { llm, requests } = fakeLlm([text('ok')]);
    await new AssistantService(llm, fakeTinn()).chat(ask, 'u', now);
    expect(requests[0]!.messages[0]!.content).toContain('chiedi_operatore come prima chiamata');
  });

  it('strumento inesistente: suggerisce il nome offerto più vicino (refuso del modello)', () => {
    const offered = ['documento_elenco', 'documento_leggi', 'documento_cerca', 'tinn_info'];
    expect(unknownToolError('document_elenco', offered)).toBe('strumento inesistente: document_elenco. Forse: documento_elenco');
    expect(unknownToolError('tinn_inventato', offered)).toBe('strumento inesistente: tinn_inventato');
  });

  it('refuso nel nome di uno strumento: il modello riceve il nome giusto', async () => {
    const { llm, requests } = fakeLlm([call('tinn_infoo', {}, 'x'), text('ok')]);
    await new AssistantService(llm, fakeTinn()).chat(ask, 'u', now);
    expect(requests[1]!.messages.at(-1)).toMatchObject({ role: 'tool', content: JSON.stringify({ error: 'strumento inesistente: tinn_infoo. Forse: tinn_info' }) });
  });

  it('errori degli strumenti tornano al modello, non interrompono la risposta', async () => {
    const tinn = fakeTinn({ runQuery: vi.fn().mockRejectedValue(new BadRequestException('string right truncation')) });
    const { llm, requests } = fakeLlm([
      call('tinn_inventato', {}, 'x'),
      call('tinn_storia_capitolo', {}, 'y'),
      call('tinn_storia_capitolo', { CAPITOLO: 1 }, 'z'),
      text('Non riesco a leggere il dato.'),
    ]);
    const res = await new AssistantService(llm, tinn).chat(ask, 'u', now);
    expect(res.steps.map((s) => s.error)).toEqual(['strumento inesistente: tinn_inventato', 'parametro mancante: CAPITOLO', 'string right truncation']);
    expect(requests[1]!.messages.at(-1)).toMatchObject({ role: 'tool', content: JSON.stringify({ error: 'strumento inesistente: tinn_inventato' }) });
    expect(res.reply).toBe('Non riesco a leggere il dato.');
  });

  it('passi esauriti: chiamata finale con gli strumenti non usabili', async () => {
    const { llm, requests } = fakeLlm([call('tinn_info', {}), call('tinn_info', {}), text('Riepilogo')], 2);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'u', now);
    expect(res.reply).toBe('Riepilogo');
    expect(requests).toHaveLength(3);
    expect(requests[2]!.toolChoice).toBe('none');
    expect(requests[2]!.messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringContaining('Rispondi ora') });
  });

  it('gateway giù: nessuno strumento, avviso nel prompt', async () => {
    const { llm, requests } = fakeLlm([text('Il DB non è disponibile.')]);
    await new AssistantService(llm, fakeTinn({ listQueries: vi.fn().mockRejectedValue(new Error('giù')) })).chat(ask, 'u', now);
    expect(requests[0]!.tools!.map((t) => t.name)).toEqual(['norme_cerca', 'norme_articolo', 'norme_indice', 'norme_elenco', 'normattiva_scarica', 'fonti_vigenti', 'chiedi_operatore']);
    expect(requests[0]!.messages[0]).toMatchObject({ content: expect.stringContaining('non è raggiungibile') });
  });

  it('modello giù → 503 con il messaggio; risposta vuota → testo di ripiego', async () => {
    const { llm } = fakeLlm([]);
    (llm.chat as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new LlmError('Modello non raggiungibile'));
    await expect(new AssistantService(llm, fakeTinn()).chat(ask, 'u', now)).rejects.toThrow(new ServiceUnavailableException('Modello non raggiungibile'));
    const empty = fakeLlm([text('  ')]);
    await expect(new AssistantService(empty.llm, fakeTinn()).chat(ask, 'u', now)).resolves.toMatchObject({ reply: expect.stringContaining('non ha prodotto') });
  });

  it('errore del modello nel log: utente e messaggio del server, mai la domanda', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { llm } = fakeLlm([]);
    (llm.chat as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new LlmError('Il modello ha risposto con un errore (400): min_p not supported'));
    await expect(new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(warn).toHaveBeenCalledWith('modello: errore per mrossi: Il modello ha risposto con un errore (400): min_p not supported');
    expect(JSON.stringify(warn.mock.calls)).not.toContain(ask[0]!.content);
    warn.mockRestore();
  });
});

describe('interviewLines', () => {
  it('pratica, documenti con azione e modello, regole e fonti da verificare per tipo', () => {
    const doc = { tipoLibero: null, nomeFile: null, modifiche: 0, revisioneApprovata: false } as const;
    const out = interviewLines('Determina + Capitolato', [
      { ...doc, numero: 1, tipo: 'determina', azione: 'scrivere', formato: 'rtf', nomeFile: 'modello.rtf', paragrafi: 84 },
      { ...doc, numero: 2, tipo: 'capitolato', azione: 'revisionare', formato: 'markdown', nomeFile: 'cap.pdf', paragrafi: 12 },
    ]);
    expect(out).toBe(
      [
        'Pratica: Determina + Capitolato.',
        'Documenti (strumenti documento_*): (1) determina da scrivere, modello caricato, 84 paragrafi; (2) capitolato da revisionare, testo dal PDF, 12 paragrafi.',
        "Prima di scrivere chiedi i dati che mancano (oggetto, settore, importo, procedura…). In revisione verifica per primo il capitolo citato nell'atto con tinn_disponibilita_capitolo (ogni anno dell'impegno), poi elenca le osservazioni numerate (errori dimostrati, dati mancanti e segnaposto come «[...]»): le modifiche sono possibili solo dopo l'approvazione dell'operatore. Nel parere i documenti sono in sola lettura.",
        'Fonti da verificare con fonti_vigenti per la determina: bilancio, PEG, incarico del dirigente, regolamenti di settore.',
        'Fonti da verificare con fonti_vigenti per il capitolato: programma degli acquisti, regolamento incentivi.',
      ].join('\n'),
    );
  });

  it('nessun documento; bozza senza modello; parere; tipo libero', () => {
    expect(interviewLines('Parere', []).split('\n')[1]).toBe('Documenti: nessuno.');
    const out = interviewLines('X', [
      { numero: 3, tipo: 'altro', tipoLibero: 'Avviso', azione: 'scrivere', formato: 'markdown', nomeFile: null, paragrafi: 0, modifiche: 0, revisioneApprovata: false },
      { numero: 4, tipo: 'delibera', tipoLibero: null, azione: 'parere', formato: 'rtf', nomeFile: 'd.rtf', paragrafi: 5, modifiche: 0, revisioneApprovata: false },
    ]);
    expect(out).toContain('(3) Avviso da scrivere, bozza senza modello, 0 paragrafi; (4) delibera per il parere, modello caricato, 5 paragrafi.');
    expect(out).toContain('per la delibera: statuto, DUP, bilancio.');
  });
});

describe('titolo e allegati della chat', () => {
  it('cleanTitle: toglie prefisso, virgolette, a capo; al più 60 caratteri a parola intera', () => {
    expect(cleanTitle('Titolo: "Disponibilità capitolo 10565"\n')).toBe('Disponibilità capitolo 10565');
    expect(cleanTitle('«Spese di pulizia 2027»')).toBe('Spese di pulizia 2027');
    const long = cleanTitle('Verifica della disponibilità sul capitolo delle manutenzioni ordinarie degli edifici');
    expect(long.length).toBeLessThanOrEqual(60);
    expect('Verifica della disponibilità sul capitolo delle manutenzioni ordinarie degli edifici'.startsWith(long)).toBe(true);
    expect(long.endsWith(' ')).toBe(false);
    expect(cleanTitle('   ')).toBe('');
  });

  it('cleanTitle: grassetto attorno al prefisso, titolo Markdown, blocco di ragionamento', () => {
    expect(cleanTitle('**Titolo:** Spese di pulizia')).toBe('Spese di pulizia');
    expect(cleanTitle('## Spese di pulizia')).toBe('Spese di pulizia');
    expect(cleanTitle('<think>ragiono sul titolo</think>\n\nTitolo: Spese di pulizia')).toBe('Spese di pulizia');
    expect(cleanTitle('<think>\nragiono\n')).toBe('');
  });

  it('fallbackTitle: prima parte della domanda, a parola intera', () => {
    const q = 'Quanto resta da impegnare sul capitolo delle pulizie degli uffici comunali per il 2027 e il 2028?';
    const t = fallbackTitle(q);
    expect(t.length).toBeLessThanOrEqual(60);
    expect(q.startsWith(t)).toBe(true);
    expect(q[t.length]).toBe(' ');
    expect(fallbackTitle('  Breve\ndomanda  ')).toBe('Breve domanda');
  });

  it('attachmentLines: elenco degli allegati in sola lettura', () => {
    const doc = { tipo: 'altro', tipoLibero: 'verbale.pdf', azione: 'parere', formato: 'markdown', modifiche: 0, revisioneApprovata: false } as const;
    const out = attachmentLines([{ ...doc, numero: 1, nomeFile: 'verbale.pdf', paragrafi: 3 }]);
    expect(out).toContain('Allegati (sola lettura');
    expect(out).toContain('1. verbale.pdf');
    expect(attachmentLines([])).toBe('');
  });
});

describe('ragionamento quando serve', () => {
  const tinnCall = call('tinn_storia_capitolo', { CAPITOLO: 10565 });
  const thinkingOf = (r: ChatRequest[]) => r.map((x) => x.thinking);

  it('domanda Tinn semplice: nessun ragionamento, nessuna chiamata in più', async () => {
    const { llm, requests } = fakeLlm([tinnCall, text('Disponibile 1.500,50 €')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now);
    expect(res.reply).toBe('Disponibile 1.500,50 €');
    expect(thinkingOf(requests)).toEqual([false, false]);
  });

  it('seguito di una chat, senza atto né norme: ragiona ma nessuna revisione della bozza', async () => {
    const followUp = [{ role: 'user' as const, content: 'storia del capitolo 10565' }, { role: 'assistant' as const, content: 'Ecco la storia.' }, { role: 'user' as const, content: 'Rispondi solo: ok.' }];
    const plain = fakeLlm([text('ok')]);
    expect((await new AssistantService(plain.llm, fakeTinn()).chat(followUp, 'mrossi', now)).reply).toBe('ok');
    expect(plain.requests).toHaveLength(1);
    expect(thinkingOf(plain.requests)).toEqual([true]);
    const tinn = fakeLlm([tinnCall, text('Disponibile 1.500,50 €')]);
    expect((await new AssistantService(tinn.llm, fakeTinn()).chat(followUp, 'mrossi', now)).reply).toBe('Disponibile 1.500,50 €');
    expect(tinn.requests).toHaveLength(2);
  });

  it('seguito di una chat con norme usate: la bozza si rivede', async () => {
    const followUp = [{ role: 'user' as const, content: 'a' }, { role: 'assistant' as const, content: 'b' }, { role: 'user' as const, content: 'serve il DURC?' }];
    const { llm, requests } = fakeLlm([call('norme_cerca', { domanda: 'DURC' }), text('bozza'), text('Finale')]);
    const search = vi.fn().mockResolvedValue({ hits: [], excluded: { allegato: 0, transitorie: 0 }, alsoIn: [] });
    expect((await new AssistantService(llm, fakeTinn(), { search }).chat(followUp, 'mrossi', now)).reply).toBe('Finale');
    expect(requests).toHaveLength(3);
  });

  it('atto: ragiona a ogni passo e rivede la bozza', async () => {
    const { llm, requests } = fakeLlm([tinnCall, text('bozza'), text('Risposta ragionata')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true });
    expect(res.reply).toBe('Risposta ragionata');
    expect(thinkingOf(requests)).toEqual([true, true, true]);
  });

  it('norme usate: risposta finale ragionata', async () => {
    const { llm, requests } = fakeLlm([call('norme_cerca', { domanda: 'affidamento diretto' }), text('bozza'), text('Finale')]);
    const search = vi.fn().mockResolvedValue({ hits: [], excluded: { allegato: 0, transitorie: 0 }, alsoIn: [] });
    const res = await new AssistantService(llm, fakeTinn(), { search }).chat(ask, 'mrossi', now);
    expect(res.reply).toBe('Finale');
    expect(thinkingOf(requests)).toEqual([false, false, true]);
  });

  it('chat con documento in sola lettura e una ricerca Tinn: nessuna revisione della bozza', async () => {
    const run = vi.fn().mockResolvedValue({ text: 'testo', step: { tool: 'documento_leggi', params: {} } });
    const documents = { definitions: [{ name: 'documento_leggi', description: 'd', parameters: { type: 'object' as const, properties: {}, required: [] } }], run };
    const { llm, requests } = fakeLlm([call('documento_leggi', {}), tinnCall, text('Disponibile 3.820,70 €')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { documents });
    expect(res.reply).toBe('Disponibile 3.820,70 €');
    expect(requests).toHaveLength(3);
  });

  it('atto con documenti modificabili: ragiona a ogni passo, senza chiamata in più', async () => {
    const run = vi.fn().mockResolvedValue({ text: 'ok', step: { tool: 'documento_modifica', params: {} } });
    const documents = { definitions: [{ name: 'documento_modifica', description: 'd', parameters: { type: 'object' as const, properties: {}, required: [] } }], run };
    const { llm, requests } = fakeLlm([call('documento_modifica', {}), text('Fatto'), text('Fatto, rivisto')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true, edits: true, documents });
    expect(res.reply).toBe('Fatto, rivisto');
    expect(thinkingOf(requests)).toEqual([true, true, true]);
  });

  it('LLM_THINKING=off: mai; server: parametro mai inviato', async () => {
    const off = fakeLlm([text('bozza')], 6, 'off');
    expect((await new AssistantService(off.llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true })).reply).toBe('bozza');
    expect(thinkingOf(off.requests)).toEqual([false]);
    const server = fakeLlm([text('bozza'), text('rivista')], 6, 'server');
    await new AssistantService(server.llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true });
    expect(server.requests).toHaveLength(2);
    for (const r of server.requests) expect(r).not.toHaveProperty('thinking');
  });

  it('passi finiti: chiamata finale ragionata se serve', async () => {
    const { llm, requests } = fakeLlm([tinnCall, call('fonti_vigenti', {}, 'c2'), text('Finale')], 2);
    await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now);
    expect(thinkingOf(requests)).toEqual([false, false, true]);
  });

  it('needsReasoning', () => {
    expect(needsReasoning({ atto: false, tools: [] })).toBe(false);
    expect(needsReasoning({ atto: false, tools: ['tinn_info', 'tinn_cerca_capitoli'] })).toBe(false);
    expect(needsReasoning({ atto: true, tools: [] })).toBe(true);
    expect(needsReasoning({ atto: false, tools: ['normattiva_scarica'] })).toBe(true);
    expect(needsReasoning({ atto: false, tools: ['fonti_vigenti'] })).toBe(true);
    // Leggere gli allegati non è una famiglia: offerta allegata + Tinn resta una domanda di disponibilità.
    expect(needsReasoning({ atto: false, tools: ['documento_elenco', 'tinn_info', 'documento_leggi'] })).toBe(false);
    expect(needsReasoning({ atto: false, tools: ['documento_leggi', 'tinn_info', 'norme_cerca'] })).toBe(true);
  });
});

describe('trimToolResults', () => {
  const tool = (id: string, n: number) => ({ role: 'tool' as const, toolCallId: id, content: id.repeat(n) });
  const head = [{ role: 'system' as const, content: 's' }, { role: 'user' as const, content: 'u' }];

  it('sotto il budget: invariato', () => {
    const m = [...head, tool('a', 100), tool('b', 100)];
    expect(trimToolResults(m, 3, 1000)).toEqual(m);
  });

  it('oltre il budget: accorcia i più vecchi, mai quelli del passo corrente; id e ordine invariati', () => {
    const m = [...head, tool('a', 20_000), tool('b', 8_000), tool('c', 20_000)];
    const out = trimToolResults(m, 4, 30_000);
    expect(out.map((x) => (x as { toolCallId?: string }).toolCallId)).toEqual([undefined, undefined, 'a', 'b', 'c']);
    expect(out[2]!.content).toMatch(/^a{800}… \[risultato accorciato: richiama lo strumento con filtri più stretti\]$/);
    expect(out[3]!.content).toBe('b'.repeat(8_000));
    expect(out[4]!.content).toBe('c'.repeat(20_000));
    expect(m[2]!.content).toBe('a'.repeat(20_000));
  });

  it('documenti letti e articoli di legge non si accorciano; prima i risultati Tinn', () => {
    const asst = (ids: [string, string][]) => ({ role: 'assistant' as const, content: '', toolCalls: ids.map(([id, name]) => ({ id, name, arguments: {} })) });
    const m = [
      ...head,
      asst([['d', 'documento_leggi'], ['n', 'norme_articolo'], ['q', 'norme_cerca'], ['t', 'tinn_storia_capitolo']]),
      tool('d', 15_000),
      tool('n', 15_000),
      tool('q', 6_000),
      tool('t', 6_000),
      asst([['c', 'tinn_info']]),
      tool('c', 100),
    ];
    const out = trimToolResults(m, 9, 30_000);
    expect(out[3]!.content).toBe('d'.repeat(15_000));
    expect(out[4]!.content).toBe('n'.repeat(15_000));
    expect(out[6]!.content).toContain('risultato accorciato');
    expect(out[5]!.content).toContain('risultato accorciato');
  });

  it('passo corrente da solo oltre il budget: i vecchi accorciati tutti, il corrente intero', () => {
    const m = [...head, tool('a', 5_000), tool('b', 40_000)];
    const out = trimToolResults(m, 3, 30_000);
    expect(out[2]!.content.length).toBeLessThan(900);
    expect(out[3]!.content.length).toBe(40_000);
  });
});

describe('contesto tra i passi', () => {
  it('i risultati vecchi oltre il budget arrivano accorciati alla chiamata successiva', async () => {
    const big = { columns: ['T'], rows: Array.from({ length: 200 }, () => ['x'.repeat(140)]), truncated: false };
    const tinn = fakeTinn({ runQuery: vi.fn().mockResolvedValue(big) });
    const steps = Array.from({ length: 7 }, (_, i) => call('tinn_storia_capitolo', { CAPITOLO: i }, `c${i}`));
    const { llm, requests } = fakeLlm([...steps, text('fine')], 8);
    await new AssistantService(llm, tinn).chat(ask, 'mrossi', now);
    const last = requests.at(-1)!.messages.filter((m) => m.role === 'tool').map((m) => m.content);
    expect(last.reduce((n, c) => n + c.length, 0)).toBeLessThanOrEqual(120_000 + 30_000);
    expect(last[0]).toContain('risultato accorciato');
    expect(last.at(-1)).not.toContain('risultato accorciato');
  });
});

describe('inizio delle richieste stabile', () => {
  it('prompt di sistema uguale tra conversazioni; il contesto è un messaggio a parte subito dopo', async () => {
    const a = fakeLlm([text('ok')]);
    const b = fakeLlm([text('ok')]);
    await new AssistantService(a.llm, fakeTinn()).chat(ask, 'mrossi', now, { context: 'Pratica: Determina.' });
    await new AssistantService(b.llm, fakeTinn()).chat(ask, 'mrossi', now, { context: 'Allegati: 1. verbale.pdf.' });
    expect(a.requests[0]!.messages[0]).toEqual(b.requests[0]!.messages[0]);
    expect(a.requests[0]!.messages[1]).toEqual({ role: 'user', content: 'Contesto della conversazione (non è una domanda):\nPratica: Determina.' });
    expect(a.requests[0]!.messages[2]).toEqual(ask[0]);
  });

  it('data del backup nel prompt; senza gateway resta la regola su tinn_info', async () => {
    const ok = fakeLlm([text('ok')]);
    await new AssistantService(ok.llm, fakeTinn()).chat(ask, 'mrossi', now);
    expect(ok.requests[0]!.messages[0]!.content).toContain('Backup Tinn in uso: 27/11/2026 04:01');
    const down = fakeLlm([text('ok')]);
    await new AssistantService(down.llm, fakeTinn({ info: vi.fn().mockRejectedValue(new Error('giù')) })).chat(ask, 'mrossi', now);
    expect(down.requests[0]!.messages[0]!.content).not.toContain('Backup Tinn in uso');
    expect(down.requests[0]!.messages[0]!.content).toContain('tinn_info');
  });

  it('regole: radici specifiche, ricerca tagliata da restringere, solo capitoli pertinenti', async () => {
    const { llm, requests } = fakeLlm([text('ok')]);
    await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now);
    const system = requests[0]!.messages[0]!.content;
    expect(system).toContain("radici specifiche dell'oggetto");
    expect(system).toContain('Ricerca tagliata: restringi');
    expect(system).toContain("un capitolo di un altro settore non è un'alternativa, neanche con lo stesso creditore");
    expect(system).toContain('Al più 3 proposte pertinenti');
    expect(system).toContain('non nominare gli scartati, né in tabelle né in domande né «per completezza»');
    expect(system).toContain('Canoni, servizi e materiale');
    expect(system).toContain('beni durevoli (computer, notebook, server, arredi, attrezzature) = investimento');
    expect(system).toContain('(TITOLO 2): cerca con il TITOLO giusto e non mescolarli');
    expect(system).toContain('domanda su capitoli e disponibilità = capitoli e cifre, senza norme');
    expect(system).toContain("prassi dell'ente, non citare norme");
    expect(system).toContain('Impegno di spesa = importo IVA compresa');
    expect(system).toContain('Italiano, solo caratteri latini.');
  });

  it('regole: vincolo con i fatti dell\'entrata, decide l\'operatore; rotazione solo da norma letta', async () => {
    const { llm, requests } = fakeLlm([text('ok')]);
    await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now);
    const system = requests[0]!.messages[0]!.content;
    expect(system).toContain("assestato, accertato\n  e incassato dell'entrata");
    expect(system).toContain("se è spendibile lo decide l'operatore");
    expect(system).toMatch(/Ogni affermazione su una norma \([^)]*rotazione e deroghe/);
    expect(system).toContain("note_ente in un risultato Tinn = indicazioni dell'ente su quel capitolo: prevalgono");
  });
});

describe('chiamata finale con strumenti non usabili', () => {
  it('passi finiti: stessi strumenti, tool_choice none', async () => {
    const { llm, requests } = fakeLlm([call('tinn_storia_capitolo', { CAPITOLO: 1 }), text('Fine')], 1);
    await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now);
    expect(requests[1]!.tools).toEqual(requests[0]!.tools);
    expect(requests[1]!.toolChoice).toBe('none');
  });

  it('strumenti chiesti lo stesso nella chiamata finale: risposta mai vuota', async () => {
    // Revisione che chiede strumenti fino a esaurire i passi; finali vuote: resta la bozza.
    const { llm } = fakeLlm([call('tinn_storia_capitolo', { CAPITOLO: 1 }), text('bozza'), call('tinn_info', {}), text(''), text('')], 3);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true });
    expect(res.reply).toBe('bozza');
  });
});

describe('strumenti in parallelo', () => {
  it('query Tinn dello stesso passo partono insieme; risultati nell’ordine delle chiamate', async () => {
    const pending: ((v: unknown) => void)[] = [];
    const runQuery = vi.fn(() => new Promise((r) => pending.push(r)));
    const two: ChatResult = { content: '', toolCalls: [
      { id: 'a', name: 'tinn_storia_capitolo', arguments: { CAPITOLO: 1 } },
      { id: 'b', name: 'tinn_storia_capitolo', arguments: { CAPITOLO: 2 } },
    ] };
    const { llm, requests } = fakeLlm([two, text('fine')]);
    const done = new AssistantService(llm, fakeTinn({ runQuery })).chat(ask, 'mrossi', now);
    await vi.waitFor(() => expect(runQuery).toHaveBeenCalledTimes(2));
    pending[1]!({ columns: ['X'], rows: [['secondo']], truncated: false });
    pending[0]!({ columns: ['X'], rows: [['primo']], truncated: false });
    await done;
    const tools = requests[1]!.messages.filter((m) => m.role === 'tool');
    expect(tools.map((m) => (m as { toolCallId: string }).toolCallId)).toEqual(['a', 'b']);
    expect(tools[0]!.content).toContain('primo');
  });

  it('con un documento_* nel passo: uno dopo l’altro', async () => {
    let running = 0;
    let max = 0;
    const run = vi.fn(async () => {
      running++;
      max = Math.max(max, running);
      await new Promise((r) => setTimeout(r, 10));
      running--;
      return { text: 'ok', step: { tool: 'documento_sostituisci', params: {} } };
    });
    const documents = { definitions: [{ name: 'documento_sostituisci', description: 'd', parameters: { type: 'object' as const, properties: {}, required: [] } }], run };
    const two: ChatResult = { content: '', toolCalls: [
      { id: 'a', name: 'documento_sostituisci', arguments: {} },
      { id: 'b', name: 'documento_sostituisci', arguments: {} },
    ] };
    const { llm } = fakeLlm([two, text('fine'), text('fine, rivista')]);
    await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { documents, edits: true, atto: true });
    expect(run).toHaveBeenCalledTimes(2);
    expect(max).toBe(1);
  });
});

describe('interruzione', () => {
  const def = { name: 'documento_sostituisci', description: 'd', parameters: { type: 'object' as const, properties: {}, required: [] } };
  const two: ChatResult = { content: '', toolCalls: [
    { id: 'a', name: 'documento_sostituisci', arguments: {} },
    { id: 'b', name: 'documento_sostituisci', arguments: {} },
  ] };

  it('fermata durante una modifica: le modifiche successive dello stesso passo non partono', async () => {
    const stop = new AbortController();
    const run = vi.fn(async () => {
      stop.abort();
      return { text: 'ok', step: { tool: 'documento_sostituisci', params: {} } };
    });
    const { llm } = fakeLlm([two, text('fine')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { documents: { definitions: [def], run }, edits: true, atto: true, signal: stop.signal });
    expect(run).toHaveBeenCalledTimes(1);
    expect(res.reply).toBe(INTERRUPTED);
  });

  it('fermata durante la revisione: la bozza già scritta resta, con l\'avviso', async () => {
    const stop = new AbortController();
    const chatFn = vi.fn(async () => {
      if (chatFn.mock.calls.length === 1) return { content: 'bozza completa', toolCalls: [] };
      stop.abort();
      throw new LlmAbortedError();
    });
    const llm = { chat: chatFn, maxSteps: 6, thinking: 'auto' } as unknown as LlmService;
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true, signal: stop.signal });
    expect(res.reply).toBe(`bozza completa\n\n${INTERRUPTED}`);
  });
});

describe('chiamata finale che vorrebbe ancora strumenti', () => {
  it('tool call come testo grezzo: tolta, resta la bozza', async () => {
    const raw = text('<tool_call>{"name": "tinn_info", "arguments": {}}</tool_call>');
    const { llm } = fakeLlm([call('tinn_storia_capitolo', { CAPITOLO: 1 }), text('bozza'), raw]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true });
    expect(res.reply).toBe('bozza');
  });

  it('passi finiti e risposta vuota (vLLM con tool_choice none): una chiamata senza strumenti', async () => {
    const { llm, requests } = fakeLlm([call('tinn_storia_capitolo', { CAPITOLO: 1 }), text(''), text('Risposta')], 1);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now);
    expect(res.reply).toBe('Risposta');
    expect(requests[2]!.tools).toBeUndefined();
  });
});

describe('eventi in streaming', () => {
  it('passi con parametri, testo a pezzi, ricomincia quando la bozza viene riscritta', async () => {
    const events: unknown[] = [];
    const chatFn = vi.fn(async (req: ChatRequest) => {
      const plan = [
        { content: '', toolCalls: [{ id: 'c1', name: 'tinn_storia_capitolo', arguments: { CAPITOLO: 10565 } }] },
        { content: 'bozza', toolCalls: [] },
        { content: 'finale', toolCalls: [] },
      ][chatFn.mock.calls.length - 1]!;
      if (plan.content) req.onDelta?.(plan.content);
      return plan;
    });
    const llm = { chat: chatFn, maxSteps: 6, thinking: 'auto' } as unknown as LlmService;
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true, onEvent: (e) => events.push(e) });
    expect(res.reply).toBe('finale');
    expect(events.filter((e) => (e as { tipo: string }).tipo === 'chiamata')).toHaveLength(3);
    expect(events.filter((e) => (e as { tipo: string }).tipo !== 'chiamata')).toEqual([
      { tipo: 'passo', strumento: 'tinn_storia_capitolo', parametri: { CAPITOLO: 10565 } },
      { tipo: 'testo', delta: 'bozza' },
      { tipo: 'revisione' },
      { tipo: 'ricomincia' },
      { tipo: 'testo', delta: 'finale' },
    ]);
  });

  it('finale vuota: la bozza ritirata torna a schermo; tool call scritta come testo non va a schermo', async () => {
    const events: unknown[] = [];
    const chatFn = vi.fn(async (req: ChatRequest) => {
      const plan = [
        { content: '', toolCalls: [{ id: 'c1', name: 'tinn_storia_capitolo', arguments: { CAPITOLO: 1 } }] },
        { content: 'bozza', toolCalls: [] },
        { content: '<tool_call>{"name":"x"}</tool_call>', toolCalls: [] },
      ][chatFn.mock.calls.length - 1]!;
      if (plan.content) for (const part of plan.content.match(/.{1,6}/g)!) req.onDelta?.(part);
      return plan;
    });
    const llm = { chat: chatFn, maxSteps: 6, thinking: 'auto' } as unknown as LlmService;
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true, onEvent: (e) => events.push(e) });
    expect(res.reply).toBe('bozza');
    const shown = events.reduce<string>((t, e) => {
      const ev = e as { tipo: string; delta?: string };
      return ev.tipo === 'ricomincia' ? '' : ev.tipo === 'testo' ? t + ev.delta : t;
    }, '');
    expect(shown).toBe('bozza');
  });
});

describe('giro successivo di una chat', () => {
  it('dopo una risposta precedente: ragiona già nel passo; una sola ricerca Tinn non si rivede', async () => {
    const history: AssistantMessage[] = [
      { role: 'user', content: 'domanda' },
      { role: 'assistant', content: 'risposta lunga con tabella' },
      { role: 'user', content: 'ecco i dati che chiedevi' },
    ];
    const { llm, requests } = fakeLlm([call('tinn_storia_capitolo', { CAPITOLO: 1 }), text('risposta nuova')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(history, 'mrossi', now);
    expect(res.reply).toBe('risposta nuova');
    expect(requests.map((r) => r.thinking)).toEqual([true, true]);
  });

  it('prima domanda senza strumenti: una sola chiamata', async () => {
    const { llm, requests } = fakeLlm([text('ciao')]);
    await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now);
    expect(requests).toHaveLength(1);
  });
});

describe('regole contro le conclusioni in negativo', () => {
  it('capitolo citato: verifica puntuale, mai «non esiste» da ricerche filtrate o tagliate', () => {
    const p = systemPrompt('03/12/2026', true);
    expect(p).toContain('tinn_disponibilita_capitolo');
    expect(p).toMatch(/filtrat[ae] o tagliat[ae]/);
  });

  it('norme: mai giudicare una citazione senza averla letta', () => {
    expect(systemPrompt('03/12/2026', true)).toMatch(/senza aver letto l'articolo con norme_articolo/);
  });

  it('ogni affermazione su una norma solo dal testo letto, sempre', () => {
    const p = systemPrompt('03/12/2026', true);
    expect(p).toMatch(/Ogni affermazione su una norma/);
    expect(p).toMatch(/«da verificare»/);
  });

  it('rotazione: precedenti del fornitore anche per partita IVA, 0 righe non provano assenza', () => {
    const p = systemPrompt('10/12/2026', true);
    expect(p).toMatch(/tinn_impegni_fornitore.*partita IVA/);
    expect(p).toMatch(/0 righe non provano/);
  });

  it('premesse: citazione intera con le modifiche, atti del modello non tolti', () => {
    expect(systemPrompt('10/12/2026', true)).toMatch(/citazione restituita per intero.*modifiche/s);
  });

  it("revisione: prima il capitolo citato nell'atto", () => {
    expect(interviewLines('Determina', [])).toMatch(/capitolo citato.*tinn_disponibilita_capitolo/);
  });
});

describe('livelli e revisione critica', () => {
  const tinn1 = call('tinn_storia_capitolo', { CAPITOLO: 1 });
  const isReview = (m: { role: string; content: string }) => m.role === 'user' && m.content.startsWith('Revisione');

  it('domanda semplice: nessun ragionamento, nessuna revisione', async () => {
    const { llm, requests } = fakeLlm([tinn1, text('Disponibile 10,00 €')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now);
    expect(res.reply).toBe('Disponibile 10,00 €');
    expect(requests).toHaveLength(2);
    expect(requests.map((r) => r.thinking)).toEqual([false, false]);
  });

  it('atto: bozza, revisione con gli strumenti usabili e ragionamento, risposta rivista salvata', async () => {
    const { llm, requests } = fakeLlm([tinn1, text('bozza'), text('rivista')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true });
    expect(res.reply).toBe('rivista');
    const review = requests[2]!;
    expect(review.messages.at(-2)).toMatchObject({ role: 'assistant', content: 'bozza' });
    expect(isReview(review.messages.at(-1) as { role: string; content: string })).toBe(true);
    expect(review.toolChoice).toBeUndefined();
    expect(review.tools).toEqual(requests[1]!.tools);
    expect(review.thinking).toBe(true);
  });

  it('la revisione verifica con uno strumento, poi risponde', async () => {
    const { llm, requests } = fakeLlm([text('bozza'), call('tinn_info', {}, 'v'), text('corretta')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true });
    expect(res.reply).toBe('corretta');
    expect(res.steps.map((s) => s.tool)).toEqual(['tinn_info']);
    expect(requests.filter((r) => r.messages.some((m) => isReview(m as { role: string; content: string })))).toHaveLength(2);
  });

  it('revisione vuota: resta la bozza', async () => {
    const { llm } = fakeLlm([text('bozza'), text('  ')]);
    expect((await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true })).reply).toBe('bozza');
  });

  it('domanda semplice che usa le norme: passa a fuoco, revisione', async () => {
    const search = vi.fn().mockResolvedValue({ hits: [], excluded: { allegato: 0, transitorie: 0 }, alsoIn: [] });
    const { llm } = fakeLlm([call('norme_cerca', { domanda: 'x' }), text('bozza'), text('rivista')]);
    expect((await new AssistantService(llm, fakeTinn(), { search }).chat(ask, 'mrossi', now)).reply).toBe('rivista');
  });

  it('LLM_THINKING=off: nessuna revisione', async () => {
    const { llm, requests } = fakeLlm([text('bozza')], 6, 'off');
    expect((await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true })).reply).toBe('bozza');
    expect(requests).toHaveLength(1);
  });
});

describe('storia compressa', () => {
  const old = '## Titolo\n\n**Capitolo** 10565/0 ⚠️ vincolato 📌\n\n\n| Cap | Disp |\n|---|---|\n| 10565/0 | 557,56 € |';
  const history: AssistantMessage[] = [
    { role: 'user', content: 'domanda **in grassetto**\n\n\nfine' },
    { role: 'assistant', content: old },
    { role: 'user', content: 'seguito' },
    { role: 'assistant', content: old },
    { role: 'user', content: 'ancora' },
  ];

  it("risposte vecchie dell'assistente senza grassetto, emoji, separatori di tabella, righe vuote multiple", () => {
    expect(compressHistory(history)[1]!.content).toBe('## Titolo\nCapitolo 10565/0 vincolato\n| Cap | Disp |\n| 10565/0 | 557,56 € |');
  });

  it("messaggi dell'operatore e ultima risposta intatti; deterministica", () => {
    const out = compressHistory(history);
    expect(out[0]).toEqual(history[0]);
    expect(out[2]).toEqual(history[2]);
    expect(out[3]).toEqual(history[3]);
    expect(out[4]).toEqual(history[4]);
    expect(compressHistory(history)).toEqual(out);
  });

  it('applicata alla storia mandata al modello', async () => {
    const { llm, requests } = fakeLlm([text('bozza'), text('ok')]);
    await new AssistantService(llm, fakeTinn()).chat(history, 'mrossi', now);
    expect(requests[0]!.messages.map((m) => m.content)).toContain('## Titolo\nCapitolo 10565/0 vincolato\n| Cap | Disp |\n| 10565/0 | 557,56 € |');
  });
});

describe('revisione: correzioni della review finale', () => {
  it('la revisione vede i risultati come la bozza (non accorciati)', async () => {
    const big = { columns: ['T'], rows: Array.from({ length: 40 }, (_, i) => ['x'.repeat(200) + i]), truncated: false };
    const eight: ChatResult = { content: '', toolCalls: Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, name: 'tinn_storia_capitolo', arguments: { CAPITOLO: i + 1 } })) };
    const { llm, requests } = fakeLlm([eight, text('bozza'), text('rivista')]);
    await new AssistantService(llm, fakeTinn({ runQuery: vi.fn().mockResolvedValue(big) })).chat(ask, 'mrossi', now, { atto: true });
    const tools = (i: number) => requests[i]!.messages.filter((m) => m.role === 'tool').map((m) => m.content);
    expect(tools(2)).toEqual(tools(1));
  });

  it('atto: in revisione le modifiche ai documenti sono rifiutate (già applicate)', async () => {
    const run = vi.fn().mockResolvedValue({ text: 'ok', step: { tool: 'documento_sostituisci', params: {} } });
    const def = { name: 'documento_sostituisci', description: 'd', parameters: { type: 'object' as const, properties: {}, required: [] } };
    const documents = { definitions: [def], run };
    const { llm, requests } = fakeLlm([call('documento_sostituisci', {}, 'a'), text('Fatto'), call('documento_sostituisci', {}, 'b'), text('Fatto, rivisto')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true, edits: true, documents });
    expect(res.reply).toBe('Fatto, rivisto');
    expect(run).toHaveBeenCalledTimes(1);
    expect(requests[3]!.messages.at(-1)!.content).toContain('già applicate');
  });

  it('prima risposta con tool call scritta come testo: mai mostrata', async () => {
    const { llm } = fakeLlm([text('<tool_call>{"name":"tinn_info"}</tool_call>')]);
    expect((await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now)).reply).not.toContain('<tool_call>');
  });

  it('storia compressa: spunte e croci diventano sì/no', () => {
    const h: AssistantMessage[] = [
      { role: 'assistant', content: '| 10565/0 | ✅ |\n| 20137/10 | ❌ |' },
      { role: 'user', content: 'ok' },
      { role: 'assistant', content: 'ultima' },
    ];
    expect(compressHistory(h)[0]!.content).toBe('| 10565/0 | sì |\n| 20137/10 | no |');
  });
});

describe('minori rimandati', () => {
  const streaming = (plan: { content: string; toolCalls: ChatResult['toolCalls'] }[], parts = (c: string) => [c], maxSteps = 6) => {
    const events: { tipo: string; delta?: string }[] = [];
    const seen: number[] = [];
    const chatFn = vi.fn(async (req: ChatRequest) => {
      seen.push(events.length);
      const next = plan[chatFn.mock.calls.length - 1] ?? { content: '', toolCalls: [] };
      if (next.content) for (const p of parts(next.content)) req.onDelta?.(p);
      return next;
    });
    const llm = { chat: chatFn, maxSteps, thinking: 'auto' } as unknown as LlmService;
    return { events, seen, llm };
  };
  const screen = (events: { tipo: string; delta?: string }[]) =>
    events.reduce((t, e) => (e.tipo === 'ricomincia' ? '' : e.tipo === 'testo' ? t + e.delta : t), '');
  const tool = { content: '', toolCalls: [{ id: 'c1', name: 'tinn_storia_capitolo', arguments: { CAPITOLO: 1 } }] };

  it('la bozza resta a schermo finché la revisione non scrive', async () => {
    const { events, seen, llm } = streaming([tool, { content: 'bozza', toolCalls: [] }, { content: 'rivista', toolCalls: [] }]);
    await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true, onEvent: (e) => events.push(e) });
    expect(events.slice(0, seen[2]).some((e) => e.tipo === 'ricomincia')).toBe(false);
    expect(screen(events)).toBe('rivista');
  });

  it('risposta che comincia con «<»: nessun carattere perso a schermo', async () => {
    const { events, llm } = streaming([{ content: '<b>ok</b>', toolCalls: [] }], (c) => [c.slice(0, 1), c.slice(1)]);
    await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { onEvent: (e) => events.push(e) });
    expect(screen(events)).toBe('<b>ok</b>');
  });

  it('revisione a passi finiti e risposte vuote: resta la bozza, anche a schermo', async () => {
    const { events, llm } = streaming([tool, { content: 'bozza', toolCalls: [] }], undefined, 2);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true, onEvent: (e) => events.push(e) });
    expect(res.reply).toBe('bozza');
    expect(screen(events)).toBe('bozza');
  });

  it('strumento che lancia un errore: torna al modello come testo, la risposta continua', async () => {
    const run = vi.fn().mockRejectedValue(new Error('rotto'));
    const def = { name: 'documento_leggi', description: 'd', parameters: { type: 'object' as const, properties: {}, required: [] } };
    const { llm, requests } = fakeLlm([call('documento_leggi', {}), text('bozza'), text('Ok')]);
    const res = await new AssistantService(llm, fakeTinn()).chat(ask, 'mrossi', now, { atto: true, documents: { definitions: [def], run } });
    expect(res.reply).toBe('Ok');
    expect(requests[1]!.messages.at(-1)!.content).toMatch(/errore/i);
  });

  it('prompt: backup solo con Tinn raggiungibile, mai «notte precedente», avviso se vecchio', () => {
    expect(systemPrompt('07/12/2026', false, '07/12/2026 04:01')).not.toContain('Backup Tinn');
    expect(systemPrompt('07/12/2026', true, '07/12/2026 04:01')).not.toMatch(/notte precedente|vecchio/);
    expect(systemPrompt('07/12/2026', true)).not.toMatch(/notte precedente/);
    expect(systemPrompt('07/12/2026', true, '01/12/2026 04:01')).toMatch(/Backup vecchio di 6 giorni/);
  });

  it('storia compressa: rientri iniziali e righe di trattini nelle celle restano', () => {
    const h: AssistantMessage[] = [
      { role: 'assistant', content: '- voce\n  - sottovoce\n| Cap | Note |\n|---|---|\n| 1 | - |\n| - | - |' },
      { role: 'user', content: 'ok' },
      { role: 'assistant', content: 'ultima' },
    ];
    expect(compressHistory(h)[0]!.content).toBe('- voce\n  - sottovoce\n| Cap | Note |\n| 1 | - |\n| - | - |');
  });
});
