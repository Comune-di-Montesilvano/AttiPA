import { describe, expect, it } from 'vitest';
import { searchScopes } from './norme.service.js';

describe('searchScopes', () => {
  it('allegati solo se la domanda nomina un allegato preciso', () => {
    expect(searchScopes('allegato II.14 direttore')).toEqual(['corpo', 'allegato']);
    expect(searchScopes('Allegato I.7 progetto')).toEqual(['corpo', 'allegato']);
    expect(searchScopes('allegato XV cantieri')).toEqual(['corpo', 'allegato']);
    expect(searchScopes('allegato A tabella')).toEqual(['corpo', 'allegato']);
    expect(searchScopes('allegato 4/2 principio contabile')).toEqual(['corpo', 'allegato']);
  });

  it('«allegati» nel senso comune degli atti non apre gli allegati delle leggi', () => {
    expect(searchScopes("quali documenti vanno allegati all'offerta")).toEqual(['corpo']);
    expect(searchScopes('documenti allegati alla domanda')).toEqual(['corpo']);
    expect(searchScopes('allegato a pena di esclusione')).toEqual(['corpo']);
  });

  it('transitorie se nominate; abrogato mai, neppure richiesto', () => {
    expect(searchScopes('disposizioni transitorie appalti')).toEqual(['corpo', 'transitorie']);
    expect(searchScopes('x', ['corpo', 'abrogato'])).toEqual(['corpo']);
  });
});
