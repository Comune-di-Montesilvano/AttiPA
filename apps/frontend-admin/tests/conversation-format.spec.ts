import { describe, expect, it, vi } from 'vitest';
import type { ConversationDocumentInfo, ConversationSummary } from '@attipa/shared-types';
import { ATTIVITA, TIPI_ATTO, attachmentLabel, callLine, changeLine, chatAttachment, convertChat, documentLabel, interviewErrors, sortConversations, usoSummary, type InterviewState } from '../src/conversation-format';

describe('scelte dell\'intervista', () => {
  it('tipi di atto e attività', () => {
    expect(TIPI_ATTO.map((t) => t.label)).toEqual(['Determina', 'Delibera', 'Ordinanza', 'Regolamento', 'Bando di gara', 'Capitolato', 'Altro']);
    expect(ATTIVITA.map((a) => [a.value, a.label])).toEqual([
      ['scrivere', 'Scrivere'],
      ['revisionare', 'Revisionare'],
      ['parere', 'Parere'],
    ]);
  });
});

describe('interviewErrors', () => {
  const file = (name: string, size = 1000) => ({ name, size });
  const ok: InterviewState = { azione: 'scrivere', documenti: [{ tipo: 'determina', tipoLibero: '', file: null }] };

  it('intervista completa: nessun errore', () => {
    expect(interviewErrors(ok)).toEqual([]);
    expect(interviewErrors({ azione: 'parere', documenti: [] })).toEqual([]);
    expect(interviewErrors({ azione: 'revisionare', documenti: [{ tipo: 'altro', tipoLibero: 'Avviso', file: file('a.PDF') }] })).toEqual([]);
  });

  it('attività o tipo mancanti, «altro» senza testo', () => {
    expect(interviewErrors({ azione: null, documenti: ok.documenti })).toEqual(['Scegli cosa fare.']);
    expect(interviewErrors({ azione: 'scrivere', documenti: [] })).toEqual(['Scegli almeno un documento.']);
    expect(interviewErrors({ azione: 'scrivere', documenti: [{ tipo: null, tipoLibero: '', file: null }] })).toEqual(['Documento 1: scegli il tipo.']);
    expect(interviewErrors({ azione: 'scrivere', documenti: [{ tipo: 'altro', tipoLibero: '  ', file: null }] })).toEqual([
      'Documento 1: scrivi che documento è.',
    ]);
  });

  it('revisione e parere senza file; troppi documenti', () => {
    expect(interviewErrors({ azione: 'revisionare', documenti: [ok.documenti[0]!] })).toEqual(['Documento 1: per la revisione carica il file.']);
    expect(interviewErrors({ azione: 'parere', documenti: [ok.documenti[0]!] })).toEqual(['Documento 1: per il parere carica il file.']);
    expect(interviewErrors({ azione: 'scrivere', documenti: Array.from({ length: 6 }, () => ok.documenti[0]!) })).toEqual(['Al massimo 5 documenti.']);
  });

  it('formato e dimensione del file', () => {
    expect(interviewErrors({ azione: 'scrivere', documenti: [{ tipo: 'determina', tipoLibero: '', file: file('modello.odt') }] })).toEqual([
      'Documento 1: formato non ammesso (RTF, DOCX o PDF).',
    ]);
    expect(interviewErrors({ azione: 'scrivere', documenti: [{ tipo: 'determina', tipoLibero: '', file: file('m.rtf', 20 * 1024 * 1024 + 1) }] })).toEqual([
      'Documento 1: file oltre 20 MB.',
    ]);
  });
});

describe('documentLabel e changeLine', () => {
  const d: ConversationDocumentInfo = {
    numero: 1,
    tipo: 'determina',
    tipoLibero: null,
    azione: 'scrivere',
    formato: 'rtf',
    nomeFile: 'Det_affid.rtf',
    paragrafi: 84,
    modifiche: 3,
    revisioneApprovata: false,
  };
  it('numero, tipo, azione, file e modifiche', () => {
    expect(documentLabel(d)).toBe('1. Determina — scrivere — Det_affid.rtf (3 modifiche)');
    expect(documentLabel({ ...d, modifiche: 1 })).toBe('1. Determina — scrivere — Det_affid.rtf (1 modifica)');
    expect(documentLabel({ ...d, numero: 2, tipo: 'bando', nomeFile: null, formato: 'markdown', modifiche: 0 })).toBe('2. Bando di gara — scrivere — bozza');
    expect(documentLabel({ ...d, tipo: 'altro', tipoLibero: 'Avviso', modifiche: 0 })).toBe('1. Avviso — scrivere — Det_affid.rtf');
  });
  it('modifica in una riga', () => {
    expect(changeLine({ documento: 1, op: 'sostituisci', n: 12, prima: 'a', dopo: 'b' })).toBe('Doc 1 §12 sostituito');
    expect(changeLine({ documento: 2, op: 'inserisci_dopo', n: 3, prima: '', dopo: 'b' })).toBe('Doc 2 §3 inserito');
    expect(changeLine({ documento: 2, op: 'elimina', n: 4, prima: 'a', dopo: '' })).toBe('Doc 2 §4 eliminato');
  });
});

describe('sortConversations', () => {
  it('fissate prima, poi le più recenti', () => {
    const c = (id: string, fissata: boolean, ultimaAttivita: string): ConversationSummary => ({ id, tipo: 'atto', titolo: id, fissata, ultimaAttivita });
    const out = sortConversations([c('a', false, '2026-12-01'), c('b', true, '2026-10-01'), c('c', false, '2026-12-02'), c('d', true, '2026-11-01')]);
    expect(out.map((x) => x.id)).toEqual(['d', 'b', 'c', 'a']);
  });
});

describe('chat', () => {
  it('chatAttachment: allegato in sola lettura col nome del file', () => {
    const f = { name: 'Verbale del 3 dicembre.pdf', size: 10 } as File;
    expect(chatAttachment(f)).toEqual({ tipo: 'altro', tipoLibero: 'Verbale del 3 dicembre.pdf', azione: 'parere', file: f });
    expect(chatAttachment({ name: 'x'.repeat(90) + '.pdf', size: 1 } as File).tipoLibero).toHaveLength(80);
  });

  it('attachmentLabel: numero e nome del file, senza tipo né attività', () => {
    const d = { numero: 2, tipo: 'altro', tipoLibero: 'verbale.pdf', azione: 'parere', formato: 'markdown', nomeFile: 'verbale.pdf', paragrafi: 3, modifiche: 0, revisioneApprovata: false } as const;
    expect(attachmentLabel(d)).toBe('2. verbale.pdf');
    expect(attachmentLabel({ ...d, nomeFile: null })).toBe('2. verbale.pdf');
  });

  it('interviewErrors: un documento già caricato non chiede il file', () => {
    expect(
      interviewErrors({ azione: 'revisionare', documenti: [{ tipo: 'determina', tipoLibero: '', file: null, uploaded: true }] }),
    ).toEqual([]);
  });
});

describe('convertChat', () => {
  const r = {
    azione: 'revisionare' as const,
    documenti: [
      { tipo: 'altro' as const, tipoLibero: 'verbale.pdf', file: null, uploaded: true },
      { tipo: 'capitolato' as const, tipoLibero: '', file: { name: 'cap.pdf', size: 1 } as File, uploaded: false },
      { tipo: 'bando' as const, tipoLibero: '', file: { name: 'bando.pdf', size: 1 } as File, uploaded: false },
    ],
  };

  it('trasforma, carica solo i nuovi; un caricamento fallito diventa una nota, non un errore', async () => {
    const calls: string[] = [];
    const problems = await convertChat('c1', r, {
      convertToAct: (id, i) => (calls.push(`atto ${id} ${i.documenti.map((d) => d.tipo).join(',')}`), Promise.resolve()),
      addDocument: (id, d) => {
        calls.push(`doc ${d.tipo}`);
        return d.tipo === 'bando' ? Promise.reject(new Error('docgen non raggiungibile')) : Promise.resolve();
      },
    });
    expect(calls).toEqual(['atto c1 altro,capitolato,bando', 'doc capitolato', 'doc bando']);
    expect(problems).toEqual(['Documento 3 (Bando di gara): docgen non raggiungibile']);
  });

  it('trasformazione rifiutata: errore, nessun caricamento', async () => {
    const add = vi.fn();
    await expect(convertChat('c1', r, { convertToAct: () => Promise.reject(new Error('no')), addDocument: add })).rejects.toThrow('no');
    expect(add).not.toHaveBeenCalled();
  });
});

describe('token delle chiamate al modello', () => {
  const c = { durataMs: 45_200, promptTokens: 12_345, completionTokens: 2_100, reasoningTokens: 1_900, fine: 'stop' };
  it('riga di una chiamata: token in/out, ragionamento, durata, fine', () => {
    expect(callLine(c)).toBe('12.345 in · 2.100 out (1.900 ragionamento) · 45 s · stop');
  });
  it('limite di token in evidenza; token non dichiarati', () => {
    expect(callLine({ ...c, fine: 'length' })).toContain('LIMITE DI TOKEN');
    expect(callLine({ durataMs: 3_000, promptTokens: null, completionTokens: null, reasoningTokens: null, fine: null })).toBe('token non dichiarati · 3 s');
  });
  it('riepilogo della risposta; vuoto senza chiamate', () => {
    const d = { ...c, durataMs: 80_000, reasoningTokens: null };
    expect(usoSummary([c, d])).toBe('2 chiamate · 24.690 in · 4.200 out (1.900 ragionamento) · 2 min 5 s');
    expect(usoSummary([])).toBe('');
  });
});
