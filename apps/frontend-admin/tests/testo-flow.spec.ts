import { describe, expect, it, vi } from 'vitest';
import type { Fonte, FonteVersione, NormaDraft } from '@attipa/shared-types';
import { uploadSourceText, type TextApi } from '../src/testo-flow';

const fonte = (p: Partial<Fonte> = {}): Fonte => ({
  id: 'f1', catalogKey: 'piao', name: 'PIAO', area: 'performance', validity: 'periodo', textRequired: true,
  notApplicableReason: null, atUrl: null, documentId: null, documentArchived: false, versionCount: 1, ...p,
});
const version: FonteVersione = {
  id: 'v1', sourceId: 'f1', periodFrom: 2026, periodTo: 2028, organ: 'deliberazione della Giunta comunale', number: '5', register: 'generale',
  registerUnit: null, actDate: '2026-01-20', executiveDate: null, validFrom: '2026-01-31', validTo: null, subject: '', atUrl: null,
  documentVersionId: null, documentVersionStatus: null, replacesId: null, notes: '',
};
const draft = { id: 'dv1', documentId: 'd1', title: 'piao.pdf' } as NormaDraft;
const file = {} as File;

const api = (p: Partial<TextApi> = {}): TextApi => ({
  upload: vi.fn().mockResolvedValue(draft),
  patchSource: vi.fn().mockResolvedValue(undefined),
  updateDraft: vi.fn().mockResolvedValue(draft),
  updateVersion: vi.fn().mockResolvedValue(undefined),
  deleteDraft: vi.fn().mockResolvedValue(undefined),
  ...p,
});

describe('uploadSourceText', () => {
  it('documento nuovo: tipo piano, collega la fonte, titolo della fonte, collega la versione', async () => {
    const a = api();
    expect(await uploadSourceText(a, fonte(), version, file)).toBe('dv1');
    expect(a.upload).toHaveBeenCalledWith(file, { kind: 'piano' });
    expect(a.patchSource).toHaveBeenCalledWith('f1', { documentId: 'd1' });
    expect(a.updateDraft).toHaveBeenCalledWith('dv1', { title: 'PIAO' });
    expect(a.updateVersion).toHaveBeenCalledWith('v1', expect.objectContaining({ documentVersionId: 'dv1', validFrom: '2026-01-31' }));
  });

  it('documento esistente: nuova versione del documento, fonte e titolo non toccati', async () => {
    const a = api();
    await uploadSourceText(a, fonte({ documentId: 'd1' }), version, file);
    expect(a.upload).toHaveBeenCalledWith(file, { documentId: 'd1' });
    expect(a.patchSource).not.toHaveBeenCalled();
    expect(a.updateDraft).not.toHaveBeenCalled();
  });

  it('collegamento della fonte fallito: la bozza appena creata si cancella (niente documenti orfani)', async () => {
    const a = api({ patchSource: vi.fn().mockRejectedValue(new Error('Documento già collegato')) });
    await expect(uploadSourceText(a, fonte(), version, file)).rejects.toThrow('Documento già collegato');
    expect(a.deleteDraft).toHaveBeenCalledWith('dv1');
    expect(a.updateVersion).not.toHaveBeenCalled();
  });

  it('collegamento della versione fallito: errore con la bozza da aprire', async () => {
    const a = api({ updateVersion: vi.fn().mockRejectedValue(new Error('Si sovrappone')) });
    await expect(uploadSourceText(a, fonte({ documentId: 'd1' }), version, file)).rejects.toMatchObject({
      message: 'Testo caricato come bozza ma non collegato alla versione: Si sovrappone',
      draftId: 'dv1',
    });
  });
});
