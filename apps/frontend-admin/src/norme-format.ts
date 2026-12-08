import type { DocumentKind, Fonte, NormaDraft } from '@attipa/shared-types';

export const KIND_LABELS: Record<DocumentKind, string> = {
  legge: 'Legge',
  regolamento: 'Regolamento',
  piano: 'Piano (DUP, PIAO)',
  modello: 'Modello',
  atto_tipo: 'Atto tipo',
};

/** Tipo del documento che contiene il testo di una fonte: DUP e PIAO sono piani, il resto regolamenti. */
export const documentKindFor = (f: Pick<Fonte, 'area'>): 'piano' | 'regolamento' =>
  f.area === 'bilancio' || f.area === 'performance' ? 'piano' : 'regolamento';

/** Modulo di revisione di una bozza. */
export interface DraftForm {
  title: string;
  reference: string;
  /** AAAA-MM-GG o ''. */
  validFrom: string;
  markdown: string;
}

export const draftFormFrom = (d: NormaDraft): DraftForm => ({
  title: d.title,
  reference: d.reference,
  validFrom: d.validFrom ?? '',
  markdown: d.markdown,
});

export interface DraftPatch {
  title?: string;
  reference?: string;
  validFrom?: string;
  markdown?: string;
}

/**
 * Corpo di PUT /norme/versioni/:id con i soli campi cambiati. La data non si invia se uguale: per un testo collegato a
 * una versione fonte il backend la rifiuta (si cambia dalla fonte). Titolo vuoto e data svuotata non sono accettati.
 */
export function draftPatch(orig: NormaDraft, f: DraftForm): DraftPatch {
  const out: DraftPatch = {};
  const title = f.title.trim();
  if (title && title !== orig.title) out.title = title;
  const reference = f.reference.trim();
  if (reference !== orig.reference) out.reference = reference;
  if (f.validFrom && f.validFrom !== (orig.validFrom ?? '')) out.validFrom = f.validFrom;
  if (f.markdown !== orig.markdown && f.markdown.trim()) out.markdown = f.markdown;
  return out;
}

/** Motivi che impediscono di pubblicare ora (campi obbligatori svuotati, modifiche non salvate, data mancante). */
export function publishBlockers(d: NormaDraft, f: DraftForm, patch: DraftPatch = draftPatch(d, f)): string[] {
  const missing: string[] = [];
  if (!f.title.trim()) missing.push('Indicare il titolo');
  if (!f.validFrom) missing.push('Indicare la data da cui il testo è vigente');
  if (!f.markdown.trim()) missing.push('Il testo è vuoto');
  if (missing.length) return missing;
  if (Object.keys(patch).length) return ['Salvare le modifiche prima di pubblicare'];
  if (!d.validFrom) return ['Indicare la data da cui il testo è vigente'];
  return [];
}

const sameForm = (a: DraftForm, b: DraftForm): boolean =>
  a.title === b.title && a.reference === b.reference && a.validFrom === b.validFrom && a.markdown === b.markdown;

/** Modulo dopo il salvataggio: quello del server, salvo modifiche fatte mentre la richiesta era in corso. */
export const formAfterSave = (sent: DraftForm, current: DraftForm, server: NormaDraft): DraftForm =>
  sameForm(sent, current) ? draftFormFrom(server) : current;

/** Avvisi da leggere prima di pubblicare (non bloccano). */
export function publishWarnings(d: NormaDraft): string[] {
  const out: string[] = [];
  if (d.kind === 'regolamento' && d.articles.length === 0) out.push('Nessun articolo riconosciuto: controllare i titoli «Art. n» nel testo');
  return [...out, ...d.warnings];
}

/** Formati che il servizio di conversione trasforma in Markdown (docgen MARKDOWN_INPUTS). */
export const NORMA_FILE_ACCEPT = '.pdf,.docx,.doc,.odt,.rtf,.html,.htm';
