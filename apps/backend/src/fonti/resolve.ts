import type { AppointmentRole, CatalogEntry, EnteTipo, FonteLivello, FonteSoglia } from '@attipa/shared-types';

/**
 * Regole di vigenza alla data, senza DB. Date sempre «AAAA-MM-GG» (giorno civile, nessun fuso):
 * i confronti tra stringhe ISO sono confronti tra date.
 */

export { todayRome } from '../norme/references.js';

export interface VersionLike {
  id: string;
  /** `periodo`: primo anno del periodo; `atto_annuale`: esercizio. */
  periodoDa?: number | null;
  periodoA?: number | null;
  validaDal: string;
  validaAl?: string | null;
  /** false se il testo collegato è ancora in bozza. */
  pubblicata: boolean;
}

export interface AppointmentLike {
  id: string;
  role: AppointmentRole;
  orgUnitId: string | null;
  interim: boolean;
  validFrom: string;
  validTo: string | null;
  /** Primo giorno in cui l'incarico non vale più. */
  revokedOn: string | null;
}

export interface UnitLike {
  id: string;
  validFrom: string;
  validTo: string | null;
}

export interface EnteFactsLike {
  popolazione?: number | null;
  dipendenti?: number | null;
}

const RANK: Record<FonteLivello, number> = { non_applicabile: 0, facoltativo: 1, condizionato: 2, obbligatorio: 3 };

function test(s: FonteSoglia, value: number): boolean {
  switch (s.operatore) {
    case '<':
      return value < s.valore;
    case '<=':
      return value <= s.valore;
    case '>':
      return value > s.valore;
    case '>=':
      return value >= s.valore;
  }
}

/** Livello di una voce per l'ente; dato mancante → livello più stringente tra i due, con avviso. */
export function livelloPer(
  entry: CatalogEntry,
  tipo: EnteTipo,
  facts: EnteFactsLike | null,
): { livello: FonteLivello; variante?: string; avviso?: string } {
  const r = entry.regole[tipo];
  const out: { livello: FonteLivello; variante?: string; avviso?: string } = { livello: r.livello };
  if (r.condizione) {
    const value = facts?.[r.condizione.campo];
    if (value === undefined || value === null) {
      out.livello = RANK[r.condizione.altrimenti] > RANK[r.livello] ? r.condizione.altrimenti : r.livello;
      out.avviso = `dato dell'ente mancante: ${r.condizione.campo}`;
    } else {
      out.livello = test(r.condizione, value) ? r.livello : r.condizione.altrimenti;
    }
  }
  if (entry.variante && out.livello !== 'non_applicabile') {
    const value = facts?.[entry.variante.campo];
    if (value !== undefined && value !== null && test(entry.variante, value)) out.variante = entry.variante.testo;
  }
  return out;
}

const latest = <T extends VersionLike>(vs: T[]): T | undefined =>
  vs.reduce<T | undefined>((best, v) => (!best || v.validaDal > best.validaDal ? v : best), undefined);

const yearOf = (d: string): number => Number(d.slice(0, 4));

/**
 * `periodo`: vale il periodo che inizia nell'anno di D (ultima versione con validaDal ≤ D);
 * altrimenti il periodo precedente più recente, in continuità.
 */
export function periodoVigente<T extends VersionLike>(versions: T[], d: string): { stato: 'presente' | 'continuita' | 'mancante'; version?: T } {
  const year = yearOf(d);
  const valid = versions.filter((v) => v.pubblicata && v.validaDal <= d && v.periodoDa !== null && v.periodoDa !== undefined);
  const current = latest(valid.filter((v) => v.periodoDa === year));
  if (current) return { stato: 'presente', version: current };
  const before = valid.filter((v) => v.periodoDa! < year);
  if (before.length === 0) return { stato: 'mancante' };
  const lastPeriod = Math.max(...before.map((v) => v.periodoDa!));
  return { stato: 'continuita', version: latest(before.filter((v) => v.periodoDa === lastPeriod))! };
}

/** `continua`: versione con validaDal ≤ D ≤ validaAl; versioni solo precedenti → scaduta. */
export function continuaVigente<T extends VersionLike>(versions: T[], d: string): { stato: 'presente' | 'scaduta' | 'mancante'; version?: T } {
  const started = versions.filter((v) => v.pubblicata && v.validaDal <= d);
  const covering = latest(started.filter((v) => !v.validaAl || v.validaAl >= d));
  if (covering) return { stato: 'presente', version: covering };
  const last = latest(started);
  return last ? { stato: 'scaduta', version: last } : { stato: 'mancante' };
}

export function deadline(entry: CatalogEntry, esercizio: number): string {
  const s = entry.scadenza!;
  return `${esercizio + (s.anno ?? 0)}-${String(s.mese).padStart(2, '0')}-${String(s.giorno).padStart(2, '0')}`;
}

/** Ultimo esercizio la cui scadenza è passata alla data D (la scadenza stessa non è ancora passata). */
export function esercizioRiferimento(entry: CatalogEntry, d: string): number {
  const e0 = yearOf(d) - (entry.scadenza?.anno ?? 0);
  return deadline(entry, e0) < d ? e0 : e0 - 1;
}

const itDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export function attoAnnualeVigente<T extends VersionLike>(
  entry: CatalogEntry,
  versions: T[],
  d: string,
): { stato: 'presente' | 'mancante'; esercizio: number; version?: T; avviso?: string } {
  const esercizio = esercizioRiferimento(entry, d);
  const version = latest(versions.filter((v) => v.pubblicata && v.periodoDa === esercizio && v.validaDal <= d));
  if (version) return { stato: 'presente', esercizio, version };
  return { stato: 'mancante', esercizio, avviso: `${entry.nome} ${esercizio}: termine superato il ${itDate(deadline(entry, esercizio))}` };
}

export const activeAt = (a: AppointmentLike, d: string): boolean =>
  a.validFrom <= d && (!a.validTo || a.validTo >= d) && (!a.revokedOn || a.revokedOn > d);

const unitActive = (u: UnitLike, d: string): boolean => u.validFrom <= d && (!u.validTo || u.validTo >= d);

/** Voci `incarico`: per struttura ogni struttura attiva coperta (interim compreso), altrimenti almeno uno attivo. */
/** Ruoli apicali che guidano direttamente una struttura (es. la Segreteria generale): la coprono senza un dirigente. */
export const APICALI_DI_STRUTTURA: readonly string[] = ['segretario', 'vicesegretario'];

export function incarichiStato<A extends AppointmentLike, U extends UnitLike>(
  entry: CatalogEntry,
  appointments: A[],
  units: U[],
  d: string,
): { stato: 'presente' | 'scaduta' | 'mancante'; scoperte: U[]; attivi: A[] } {
  const roles = new Set(entry.ruoli ?? []);
  const mine = appointments.filter((a) => roles.has(a.role));
  const attivi = mine.filter((a) => activeAt(a, d));
  if (entry.perStruttura) {
    const apicali = appointments.filter((a) => APICALI_DI_STRUTTURA.includes(a.role) && a.orgUnitId && activeAt(a, d));
    const coperta = (u: U) => attivi.some((a) => a.orgUnitId === u.id) || apicali.some((a) => a.orgUnitId === u.id);
    const scoperte = units.filter((u) => unitActive(u, d) && !coperta(u));
    const anyUnit = units.some((u) => unitActive(u, d));
    return { stato: anyUnit && scoperte.length === 0 ? 'presente' : 'mancante', scoperte, attivi };
  }
  if (attivi.length > 0) return { stato: 'presente', scoperte: [], attivi };
  return { stato: mine.some((a) => a.validFrom <= d) ? 'scaduta' : 'mancante', scoperte: [], attivi };
}

export function addDays(iso: string, n: number): string {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
