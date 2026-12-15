import {
  AT_RAMO_ALTRI,
  FONTE_AREE,
  type AppointmentRole,
  type CatalogoItem,
  type ChecklistItem,
  type EnteTipo,
  type FonteArea,
  type FonteStato,
  type FonteValidita,
  type FonteVersione,
  type Incarico,
} from '@attipa/shared-types';

export const AREA_LABELS: Record<FonteArea, string> = {
  statuto_regolamenti: 'Statuto e regolamenti',
  organizzazione: 'Organizzazione',
  bilancio: 'Bilancio e programmazione',
  performance: 'Performance, PIAO e anticorruzione',
  incarichi: 'Incarichi',
};

export const STATO_LABELS: Record<FonteStato, string> = {
  presente: 'presente',
  continuita: 'in continuità',
  mancante: 'mancante',
  scaduta: 'scaduta',
  non_applicabile: 'non applicabile',
  facoltativa: 'facoltativa',
};

/** Colori Mantine per lo stato. */
export const STATO_COLORS: Record<FonteStato, string> = {
  presente: 'green',
  continuita: 'yellow',
  mancante: 'red',
  scaduta: 'orange',
  non_applicabile: 'gray',
  facoltativa: 'gray',
};

export const VALIDITA_LABELS: Record<FonteValidita, string> = {
  periodo: 'per periodo (es. triennio)',
  continua: 'continua (fino alla successiva)',
  atto_annuale: 'un atto per esercizio',
  atto: 'atti nell\'esercizio',
  incarico: 'incarico',
};

export const ENTE_TIPO_LABELS: Record<EnteTipo, string> = {
  comune: 'Comune',
  provincia: 'Provincia',
  citta_metropolitana: 'Città metropolitana',
  unione_comuni: 'Unione di comuni',
};

export const ROLE_LABELS_UI: Record<AppointmentRole, string> = {
  dirigente: 'Dirigente',
  responsabile_servizio: 'Responsabile di servizio',
  eq: 'Elevata qualificazione',
  segretario: 'Segretario generale',
  vicesegretario: 'Vicesegretario',
  rpct: 'RPCT',
  rtd: 'Responsabile transizione digitale',
  dpo: 'DPO',
  datore_lavoro: 'Datore di lavoro (sicurezza)',
  gestore_antiriciclaggio: 'Gestore antiriciclaggio',
  responsabile_conservazione: 'Responsabile della conservazione',
  oiv_ndv: 'OIV / nucleo di valutazione',
  revisore: 'Revisore dei conti',
  altro: 'Altro',
};

/** AAAA-MM-GG → GG/MM/AAAA; vuoto → trattino. */
export const itDate = (iso: string | null | undefined): string => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');

/** Data digitata (GG/MM/AAAA, separatori / . -, oppure AAAA-MM-GG) → AAAA-MM-GG; non valida → null. */
export function parseItDate(input: string): string | null {
  const s = input.trim();
  let y: number, m: number, d: number;
  let r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (r) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else {
    r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
    if (!r) return null;
    [d, m, y] = [Number(r[1]), Number(r[2]), Number(r[3])];
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Oggi (Europe/Rome) in AAAA-MM-GG. */
export const todayIso = (): string => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });

export interface AreaGroup {
  area: FonteArea;
  label: string;
  items: ChecklistItem[];
}

/** Voci raggruppate nell'ordine delle aree, senza gruppi vuoti. */
export function groupByArea(items: ChecklistItem[]): AreaGroup[] {
  return FONTE_AREE.map((area) => ({ area, label: AREA_LABELS[area], items: items.filter((i) => i.area === area) })).filter((g) => g.items.length > 0);
}

const periodo = (from: number | null, to: number | null): string => (from === null ? '' : to && to !== from ? ` (${from}-${to})` : ` (${from})`);

/** «deliberazione … n. 80 del 20/12/2025 (2026-2028)». */
export const versioneLabel = (v: Pick<FonteVersione, 'organ' | 'number' | 'actDate' | 'periodFrom' | 'periodTo'>): string =>
  `${v.organ} n. ${v.number} del ${itDate(v.actDate)}${periodo(v.periodFrom, v.periodTo)}`;

/** Campo «sostituisce» della versione: per i regolamenti indica una modifica, citata con l'atto di approvazione. */
export function replacesField(validity: FonteValidita): { label: string; description: string } | null {
  if (validity === 'incarico') return null;
  if (validity === 'continua') {
    return { label: 'Modifica la versione', description: "vuoto = nuovo testo approvato; se valorizzato, la citazione riporta l'atto di approvazione e le modifiche" };
  }
  if (validity === 'periodo') {
    return { label: 'Aggiorna o sostituisce', description: "stesso periodo: la citazione riporta l'atto di approvazione e gli aggiornamenti" };
  }
  return { label: 'Aggiorna o sostituisce', description: "si cita solo l'atto che sostituisce" };
}

const nullIfEmpty = (s: string): string | null => (s.trim() === '' ? null : s.trim());
function intField(v: number | string, campo: string): number | null {
  const s = String(v).trim();
  if (s === '') return null;
  const n = Number(s);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${campo} non valido: «${s}»`);
  return n;
}
const intOrNull = (s: string): number | null => intField(s, 'Anno');

/** Corpo di POST dei dati dell'ente: interi o null (input parziale → errore, non null silenzioso). */
export function factFormToDto(f: { asOf: string; population: number | string; employees: number | string; source: string }) {
  return {
    asOf: f.asOf,
    population: intField(f.population, 'Popolazione'),
    employees: intField(f.employees, 'Numero dei dipendenti'),
    source: f.source.trim(),
  };
}

/** Data del filtro: vuota → oggi (senza data il backend restituirebbe tutti gli incarichi). */
export const dateOrToday = (d: string): string => d || todayIso();

/** Modulo delle versioni: tutti testi, come nei campi. */
export interface VersionForm {
  periodFrom: string;
  periodTo: string;
  organ: string;
  number: string;
  register: 'generale' | 'settore';
  registerUnit: string;
  actDate: string;
  executiveDate: string;
  validFrom: string;
  validTo: string;
  subject: string;
  atUrl: string;
  replacesId: string;
  /** Testo collegato (gestito dalla pagina Norme): conservato nelle modifiche. */
  documentVersionId: string;
  notes: string;
}

export const emptyVersionForm = (organ = ''): VersionForm => ({
  periodFrom: '',
  periodTo: '',
  organ,
  number: '',
  register: 'generale',
  registerUnit: '',
  actDate: '',
  executiveDate: '',
  validFrom: '',
  validTo: '',
  subject: '',
  atUrl: '',
  replacesId: '',
  documentVersionId: '',
  notes: '',
});

export const versionFormFrom = (v: FonteVersione): VersionForm => ({
  periodFrom: v.periodFrom === null ? '' : String(v.periodFrom),
  periodTo: v.periodTo === null ? '' : String(v.periodTo),
  organ: v.organ,
  number: v.number,
  register: v.register,
  registerUnit: v.registerUnit ?? '',
  actDate: v.actDate,
  executiveDate: v.executiveDate ?? '',
  validFrom: v.validFrom,
  validTo: v.validTo ?? '',
  subject: v.subject,
  atUrl: v.atUrl ?? '',
  replacesId: v.replacesId ?? '',
  documentVersionId: v.documentVersionId ?? '',
  notes: v.notes,
});

/** Corpo di POST /fonti/:id/versioni e PUT /fonti/versioni/:id. */
export function versionFormToDto(f: VersionForm) {
  return {
    periodFrom: intOrNull(f.periodFrom),
    periodTo: intOrNull(f.periodTo),
    organ: f.organ.trim(),
    number: f.number.trim(),
    register: f.register,
    registerUnit: f.register === 'settore' ? nullIfEmpty(f.registerUnit) : null,
    actDate: f.actDate,
    executiveDate: nullIfEmpty(f.executiveDate),
    validFrom: f.validFrom,
    validTo: nullIfEmpty(f.validTo),
    subject: f.subject.trim(),
    atUrl: nullIfEmpty(f.atUrl),
    replacesId: nullIfEmpty(f.replacesId),
    documentVersionId: nullIfEmpty(f.documentVersionId),
    notes: f.notes.trim(),
  };
}
export type VersionDto = ReturnType<typeof versionFormToDto>;

/** PUT di una versione che cambia solo il testo collegato (null = scollega): gli estremi restano quelli salvati. */
export const linkTextDto = (v: FonteVersione, documentVersionId: string | null): VersionDto => ({
  ...versionFormToDto(versionFormFrom(v)),
  documentVersionId,
});

export interface AppointmentForm {
  role: AppointmentRole;
  roleLabel: string;
  person: string;
  orgUnitId: string;
  interim: boolean;
  actType: string;
  actNumber: string;
  actDate: string;
  validFrom: string;
  validTo: string;
  tiedToMandate: boolean;
  revokedOn: string;
  revokedByAct: string;
  notes: string;
}

export const emptyAppointmentForm = (): AppointmentForm => ({
  role: 'dirigente',
  roleLabel: '',
  person: '',
  orgUnitId: '',
  interim: false,
  actType: '',
  actNumber: '',
  actDate: '',
  validFrom: '',
  validTo: '',
  tiedToMandate: false,
  revokedOn: '',
  revokedByAct: '',
  notes: '',
});

export const appointmentFormFrom = (a: Incarico): AppointmentForm => ({
  role: a.role,
  roleLabel: a.roleLabel ?? '',
  person: a.person,
  orgUnitId: a.orgUnitId ?? '',
  interim: a.interim,
  actType: a.actType,
  actNumber: a.actNumber,
  actDate: a.actDate,
  validFrom: a.validFrom,
  validTo: a.validTo ?? '',
  tiedToMandate: a.tiedToMandate,
  revokedOn: a.revokedOn ?? '',
  revokedByAct: a.revokedByAct ?? '',
  notes: a.notes,
});

/** Corpo di POST /fonti/incarichi e PUT /fonti/incarichi/:id. */
export function appointmentFormToDto(f: AppointmentForm) {
  return {
    role: f.role,
    roleLabel: f.role === 'altro' ? nullIfEmpty(f.roleLabel) : null,
    person: f.person.trim(),
    orgUnitId: nullIfEmpty(f.orgUnitId),
    interim: f.interim,
    actType: f.actType.trim(),
    actNumber: f.actNumber.trim(),
    actDate: f.actDate,
    validFrom: f.validFrom,
    validTo: nullIfEmpty(f.validTo),
    tiedToMandate: f.tiedToMandate,
    revokedOn: nullIfEmpty(f.revokedOn),
    revokedByAct: nullIfEmpty(f.revokedByAct),
    notes: f.notes.trim(),
  };
}
export type AppointmentDtoBody = ReturnType<typeof appointmentFormToDto>;

/** Rami di Amministrazione Trasparente del catalogo per la tabella dell'Ente: il ramo delle fonti proprie per primo. */
export function ramiDelCatalogo(catalogo: Pick<CatalogoItem, 'at'>[]): string[] {
  return [AT_RAMO_ALTRI, ...[...new Set(catalogo.map((c) => c.at.ramo))].filter((r) => r !== AT_RAMO_ALTRI).sort((a, b) => a.localeCompare(b, 'it'))];
}

/** Indirizzi dei rami da salvare: spazi tolti, rami senza indirizzo omessi. */
export function ramiToDto(rami: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(rami).map(([k, v]) => [k, v.trim()] as const).filter(([, v]) => v));
}
