import type { RtfEdit } from '@attipa/shared-types';

/** Modifica rifiutata su una bozza: il messaggio va al modello così com'è (come EditError di docgen). */
export class BlockEditError extends Error {}

/** Blocchi di una bozza Markdown: testo tra righe vuote (una o più), senza blocchi vuoti. */
export function splitBlocks(md: string): string[] {
  return md
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((b) => b.replace(/^\n+|\s+$/g, ''))
    .filter((b) => b.trim() !== '');
}

export const joinBlocks = (blocks: string[]): string => blocks.join('\n\n');

/** Stessa semantica di apply() di docgen su un RTF: `n` riferito allo stato corrente, inserisci_dopo 0 = in testa. */
export function applyBlocks(blocks: string[], edit: RtfEdit): string[] {
  const low = edit.op === 'inserisci_dopo' ? 0 : 1;
  if (!Number.isInteger(edit.n) || edit.n < low || edit.n > blocks.length) {
    throw new BlockEditError(`paragrafo ${edit.n} inesistente: il documento ne ha ${blocks.length}`);
  }
  const out = [...blocks];
  if (edit.op === 'elimina') {
    out.splice(edit.n - 1, 1);
    return out;
  }
  const added = splitBlocks(edit.testo ?? '');
  if (!added.length) throw new BlockEditError('testo vuoto: per togliere il paragrafo usa elimina');
  if (edit.op === 'sostituisci') out.splice(edit.n - 1, 1, ...added);
  else out.splice(edit.n, 0, ...added);
  return out;
}
