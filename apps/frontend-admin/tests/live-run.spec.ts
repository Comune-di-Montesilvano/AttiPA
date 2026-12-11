import { describe, expect, it } from 'vitest';
import type { AssistantStreamEvent, LlmCallInfo } from '@attipa/shared-types';
import { applyEvent, currentLine, fromRun, looksLooping, openCallLabel, promptSummary, pendingQuestion, startRun, timeline } from '../src/live-run';

const call = (fine: string): LlmCallInfo => ({ durataMs: 5_000, promptTokens: 100, completionTokens: 20, reasoningTokens: 10, fine });
const run = (events: AssistantStreamEvent[], t0 = 0) => events.reduce((r, e, i) => applyEvent(r, e, t0 + i * 1000), startRun(t0));

describe('risposta in corso', () => {
  it('il ragionamento resta legato alla sua chiamata; la successiva riparte da zero', () => {
    const r = run([
      { tipo: 'ragionamento', delta: 'penso ' },
      { tipo: 'ragionamento', delta: 'ancora' },
      { tipo: 'chiamata', chiamata: call('tool_calls') },
      { tipo: 'passo', strumento: 'norme_articolo', parametri: { articolo: '3' } },
      { tipo: 'ragionamento', delta: 'letto' },
    ]);
    expect(r.chiamate.map((c) => [c.info?.fine ?? null, c.ragionamento])).toEqual([
      ['tool_calls', 'penso ancora'],
      [null, 'letto'],
    ]);
    expect(r.passi).toEqual(['norme_articolo: articolo=3']);
    expect(r.pezzi).toBe(1);
    expect(r.fase).toBe('ragiona');
  });

  it('fasi: scrive, poi strumenti dopo una chiamata con tool_calls; ricomincia azzera il testo', () => {
    expect(run([{ tipo: 'testo', delta: 'a' }]).fase).toBe('scrive');
    expect(run([{ tipo: 'chiamata', chiamata: call('tool_calls') }]).fase).toBe('strumenti');
    expect(run([{ tipo: 'chiamata', chiamata: call('stop') }]).fase).toBe('attesa');
    expect(run([{ tipo: 'testo', delta: 'bozza' }, { tipo: 'ricomincia' }]).testo).toBe('');
  });

  it('prima chiamata del giro: caratteri e velocità in caratteri (un frammento non è un token)', () => {
    const r = run([{ tipo: 'ragionamento', delta: 'x'.repeat(1_000) }, { tipo: 'ragionamento', delta: 'y'.repeat(1_345) }], 0);
    expect(currentLine(r, 50_000)).toBe('ragiona · 50 s · 2.345 caratteri · 46,9 car/s');
    expect(currentLine(startRun(0), 3_000)).toBe('in attesa del modello · 3 s');
  });

  it('chiamate successive: token stimati con il rapporto token/caratteri della chiamata finita', () => {
    // Decodifica speculativa: 5 frammenti, 400 caratteri, 100 token veri → 0,25 token per carattere.
    const first = Array.from({ length: 5 }, (): AssistantStreamEvent => ({ tipo: 'ragionamento', delta: 'a'.repeat(80) }));
    const r = run([...first, { tipo: 'chiamata', chiamata: { ...call('tool_calls'), completionTokens: 100 } }], 0);
    const gen = applyEvent(applyEvent(r, { tipo: 'ragionamento', delta: 'b'.repeat(400) }, 30_000), { tipo: 'ragionamento', delta: 'c'.repeat(400) }, 31_000);
    expect(currentLine(gen, 40_000)).toBe('ragiona · 10 s · ≈ 200 token · 20,0 token/s');
  });

  it('tempo e velocità dal primo frammento del modello, non dalla fine degli strumenti', () => {
    const r = run([{ tipo: 'chiamata', chiamata: call('tool_calls') }], 0);
    const gen = applyEvent(applyEvent(r, { tipo: 'ragionamento', delta: 'a' }, 30_000), { tipo: 'ragionamento', delta: 'b' }, 31_000);
    expect(currentLine(gen, 32_000)).toBe('ragiona · 2 s · 2 caratteri · 1,0 car/s');
  });

  it('esecuzione degli strumenti: solo il tempo', () => {
    const r = run([{ tipo: 'chiamata', chiamata: call('tool_calls') }], 10_000);
    expect(currentLine(r, 14_000)).toBe('esegue gli strumenti · 4 s');
  });
});

describe('ragionamento che gira a vuoto', () => {
  const frase = "Actually, the threshold for the dedicated account is 150,000 euro, let me recall the exact text";
  it('stessa frase ripetuta più volte → sì', () => {
    expect(looksLooping(`Inizio.\n${frase}.\nAltro pensiero diverso dal resto.\n${frase}.\n${frase}.`)).toBe(true);
  });
  it('ragionamento normale o frasi brevi ripetute → no', () => {
    expect(looksLooping(`${frase}.\nOra leggo l'articolo 3 con lo strumento.\n${frase}.`)).toBe(false);
    expect(looksLooping('Let me think.\nLet me think.\nLet me think.\nLet me think.')).toBe(false);
  });
});

describe('giro dal server', () => {
  it('stato completo del giro → pagina: domanda, passi leggibili, chiamate, testo; fase dalla chiamata in corso', () => {
    const r = fromRun(
      {
        id: 'g', stato: 'in_corso', domanda: 'Quanto resta?', inizio: '', fine: null, errore: null, messaggioId: null,
        passi: [{ strumento: 'tinn_info', parametri: {} }],
        testo: '',
        chiamate: [{ info: call('tool_calls'), ragionamento: 'a' }, { info: null, ragionamento: 'sto pensando' }],
      },
      5_000,
    );
    expect(r).toMatchObject({ domanda: 'Quanto resta?', passi: ['tinn_info'], testo: '', inizio: 5_000, pezzi: 0, fase: 'ragiona' });
    expect(r.chiamate).toHaveLength(2);
  });
  it('giro finito: nessuna chiamata in corso aggiunta', () => {
    const r = fromRun({ id: 'g', stato: 'finito', domanda: 'd', inizio: '', fine: '', errore: null, messaggioId: 'm', passi: [], testo: 'ok', chiamate: [{ info: call('stop'), ragionamento: 'x' }] }, 0);
    expect(r.chiamate).toEqual([{ info: call('stop'), ragionamento: 'x' }]);
    expect(r.fase).toBe('attesa');
  });
});

describe('conversazione a video', () => {
  const msg = (id: string, ruolo: 'user' | 'assistant', contenuto: string, creato: string) => ({ id, ruolo, contenuto, steps: [], modifiche: [], uso: [], giroId: null, creato });
  it('messaggi e giri falliti in ordine di tempo', () => {
    const t = timeline(
      [msg('1', 'user', 'a', '2026-12-10T10:00:00Z'), msg('2', 'assistant', 'b', '2026-12-10T10:01:00Z'), msg('3', 'user', 'c', '2026-12-10T10:05:00Z')],
      [{ id: 'g', stato: 'errore', domanda: 'x', inizio: '2026-12-10T10:02:00Z', errore: 'giù' }],
    );
    expect(t.map((x) => ('m' in x ? x.m.id : x.g.id))).toEqual(['1', '2', 'g', '3']);
  });
  it('domanda del giro in corso: mostrata solo se la conversazione non la contiene già come ultimo messaggio', () => {
    const run = startRun(0, 'Quanto resta?');
    expect(pendingQuestion(run, [msg('1', 'assistant', 'ciao', '')])).toBe('Quanto resta?');
    expect(pendingQuestion(run, [msg('1', 'user', 'Quanto resta?', '')])).toBeNull();
    expect(pendingQuestion(null, [])).toBeNull();
  });
});

describe('chiamata senza statistiche', () => {
  it('giro in corso: riga dal vivo; giro finito: interrotta, non «in corso»', () => {
    const r = startRun(0);
    expect(openCallLabel(r, 3_000, true)).toBe('In corso: in attesa del modello · 3 s');
    expect(openCallLabel(r, 3_000, false)).toBe('Chiamata interrotta prima della fine');
  });
});

describe('prompt mandato al modello (debug)', () => {
  it('riepilogo: messaggi per ruolo, caratteri, strumenti offerti, ragionamento', () => {
    expect(
      promptSummary({
        messaggi: [
          { ruolo: 'system', testo: 'x'.repeat(12_000) },
          { ruolo: 'user', testo: 'Domanda' },
          { ruolo: 'assistant', testo: '', chiamate: [{ nome: 'tinn_info', parametri: {} }] },
          { ruolo: 'tool', testo: '{}' },
        ],
        strumenti: ['tinn_info', 'norme_articolo'],
        ragionamento: true,
        toolChoice: null,
      }),
    ).toBe('Prompt: 4 messaggi · 12.009 caratteri · 2 strumenti · ragionamento sì');
    expect(promptSummary({ messaggi: [], strumenti: [], ragionamento: null, toolChoice: 'none' })).toBe(
      'Prompt: 0 messaggi · 0 caratteri · 0 strumenti (non usabili) · ragionamento deciso dal server',
    );
  });
});

describe('bozza in revisione', () => {
  const ev = (r: ReturnType<typeof startRun>, ...es: AssistantStreamEvent[]) => es.reduce((x, e) => applyEvent(x, e, 0), r);

  it('la bozza resta a video segnata come in revisione; la risposta rivista toglie il segno', () => {
    const draft = ev(startRun(0), { tipo: 'testo', delta: 'bozza' }, { tipo: 'chiamata', chiamata: call('stop') }, { tipo: 'revisione' });
    expect(draft).toMatchObject({ testo: 'bozza', revisione: true });
    expect(draft.chiamate.at(-1)).toMatchObject({ info: null, revisione: true });
    const final = ev(draft, { tipo: 'ragionamento', delta: 'ricontrollo' }, { tipo: 'ricomincia' }, { tipo: 'testo', delta: 'finale' });
    expect(final).toMatchObject({ testo: 'finale', revisione: false });
  });

  it('revisione con strumenti: la chiamata successiva resta di revisione', () => {
    const r = ev(startRun(0), { tipo: 'chiamata', chiamata: call('stop') }, { tipo: 'revisione' }, { tipo: 'chiamata', chiamata: call('tool_calls') });
    expect(r.chiamate.map((c) => Boolean(c.revisione))).toEqual([false, true, true]);
  });

  it('giro riaperto durante la revisione: bozza ancora segnata', () => {
    const r = fromRun(
      { id: 'g', stato: 'in_corso', domanda: 'd', inizio: '', fine: null, errore: null, messaggioId: null, passi: [], testo: 'bozza', chiamate: [{ info: call('stop'), ragionamento: '' }, { info: null, ragionamento: 'r', revisione: true }] },
      0,
    );
    expect(r.revisione).toBe(true);
    expect(fromRun({ id: 'g', stato: 'finito', domanda: 'd', inizio: '', fine: '', errore: null, messaggioId: 'm', passi: [], testo: 'ok', chiamate: [{ info: call('stop'), ragionamento: '', revisione: true }] }, 0).revisione).toBe(false);
  });
});
