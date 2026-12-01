import { LAW_AREAS, type CatalogLaw, type CatalogLawStatus, type LawArea, type NormaQueued } from '@attipa/shared-types';

const LABELS: Record<CatalogLawStatus, string> = {
  presente: 'Presente',
  in_coda: 'In coda',
  in_corso: 'In download',
  errore: 'Errore',
  mancante: 'Da scaricare',
  abrogata: 'Abrogata',
  archiviata: 'Archiviata',
};

const COLORS: Record<CatalogLawStatus, string> = {
  presente: 'green',
  in_coda: 'blue',
  in_corso: 'blue',
  errore: 'red',
  mancante: 'gray',
  abrogata: 'orange',
  archiviata: 'gray',
};

export const statusLabel = (s: CatalogLawStatus): string => LABELS[s];
export const statusColor = (s: CatalogLawStatus): string => COLORS[s];

/** Voci per area nell'ordine di LAW_AREAS; una voce compare in ogni sua area; aree vuote omesse. */
export function groupByArea(voci: CatalogLaw[]): { area: LawArea; label: string; voci: CatalogLaw[] }[] {
  return LAW_AREAS.map((a) => ({ area: a.value, label: a.label, voci: voci.filter((v) => v.aree.includes(a.value)) })).filter((g) => g.voci.length);
}

/** Messaggio per una legge rimasta in coda (risposta 202 dell'aggiunta per URN). */
export function queuedText(q: NormaQueued): string {
  const where = q.posizione ? `in coda, posizione ${q.posizione}` : 'in download';
  return `Legge ${where}: comparirà nell'elenco a download concluso (stato nel Catalogo leggi).`;
}
