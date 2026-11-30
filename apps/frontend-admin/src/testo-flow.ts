import type { Fonte, FonteVersione, NormaDraft } from '@attipa/shared-types';
import { linkTextDto, type VersionDto } from './fonti-format';
import { documentKindFor, type DraftPatch } from './norme-format';

/** Chiamate usate dal caricamento del testo di una fonte (iniettate per i test). */
export interface TextApi {
  upload(file: File, opts: { documentId?: string; kind?: 'regolamento' | 'piano' }): Promise<NormaDraft>;
  patchSource(id: string, p: { documentId: string | null }): Promise<unknown>;
  updateDraft(id: string, p: DraftPatch): Promise<unknown>;
  updateVersion(id: string, v: VersionDto): Promise<unknown>;
  deleteDraft(id: string): Promise<unknown>;
}

/** Bozza creata ma non collegata alla versione: il messaggio dice dove ritrovarla. */
export class DraftNotLinkedError extends Error {
  constructor(
    readonly draftId: string,
    cause: unknown,
  ) {
    super(`Testo caricato come bozza ma non collegato alla versione: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'DraftNotLinkedError';
  }
}

/**
 * upload → (documento nuovo: collega la fonte, titolo della fonte) → collega la versione. Restituisce la bozza da rivedere.
 * Se il collegamento della fonte fallisce la bozza (e il documento nuovo) si cancella: niente documenti orfani.
 */
export async function uploadSourceText(api: TextApi, fonte: Fonte, v: FonteVersione, file: File): Promise<string> {
  const d = fonte.documentId ? await api.upload(file, { documentId: fonte.documentId }) : await api.upload(file, { kind: documentKindFor(fonte) });
  if (!fonte.documentId) {
    try {
      await api.patchSource(fonte.id, { documentId: d.documentId });
    } catch (e) {
      await api.deleteDraft(d.id).catch(() => undefined);
      throw e;
    }
  }
  try {
    if (!fonte.documentId && d.title !== fonte.name) await api.updateDraft(d.id, { title: fonte.name });
    await api.updateVersion(v.id, linkTextDto(v, d.id));
  } catch (e) {
    throw new DraftNotLinkedError(d.id, e);
  }
  return d.id;
}
