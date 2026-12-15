import { AT_RAMO_ALTRI } from '@attipa/shared-types';
import type {
  AppointmentRole,
  CatalogEntry,
  ChecklistItem,
  EnteSettings,
  FonteArea,
  FonteLivello,
  FonteStato,
  FonteValidita,
  FonteVigente,
  Incarico,
  IncaricoVigente,
  OrgUnitInfo,
  VersioneVigente,
} from '@attipa/shared-types';
import { CATALOG } from './catalog.js';
import {
  activeAt,
  addDays,
  attoAnnualeVigente,
  continuaVigente,
  deadline,
  incarichiStato,
  livelloPer,
  periodoVigente,
  type EnteFactsLike,
  type VersionLike,
} from './resolve.js';

/**
 * Checklist e fonti vigenti alla data D, senza DB: il servizio carica tutto e passa qui.
 * Stati: presente, continuita (periodo precedente), mancante, scaduta, non_applicabile, facoltativa.
 */

export interface SourceRow {
  id: string;
  catalogKey: string | null;
  name: string;
  area: FonteArea;
  validity: FonteValidita;
  textRequired: boolean;
  notApplicableReason: string | null;
  atUrl: string | null;
  documentId: string | null;
}

export interface VersionRow {
  id: string;
  sourceId: string;
  periodFrom: number | null;
  periodTo: number | null;
  organ: string;
  number: string;
  actDate: string;
  validFrom: string;
  validTo: string | null;
  atUrl: string | null;
  documentVersionId: string | null;
  /** Versione modificata da questa (nota di aggiornamento, modifica di PIAO o regolamento). */
  replacesId?: string | null;
}

export interface ChecklistInput {
  ente: EnteSettings | null;
  facts: EnteFactsLike;
  sources: SourceRow[];
  versions: VersionRow[];
  appointments: Incarico[];
  units: OrgUnitInfo[];
  /** Id delle versioni di documento pubblicate (tra quelle collegate). */
  documentsPublished: Set<string>;
  /** Regolamenti e piani pubblicati non collegati a nessuna fonte. */
  publishedUnlinked: { id: string; title: string }[];
}

const SCADENZA_GIORNI = 60;

export const ROLE_LABELS: Record<AppointmentRole, string> = {
  dirigente: 'dirigente',
  responsabile_servizio: 'responsabile',
  eq: 'elevata qualificazione',
  segretario: 'segretario generale',
  vicesegretario: 'vicesegretario',
  rpct: 'responsabile della prevenzione della corruzione e della trasparenza',
  rtd: 'responsabile per la transizione digitale',
  dpo: 'responsabile della protezione dei dati',
  datore_lavoro: 'datore di lavoro per la sicurezza',
  gestore_antiriciclaggio: 'gestore delle segnalazioni antiriciclaggio',
  responsabile_conservazione: 'responsabile della conservazione',
  oiv_ndv: 'componente dell\'OIV o del nucleo di valutazione',
  revisore: 'revisore dei conti',
  altro: 'altro',
};

export const itDate = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

const fill = (template: string, values: Record<string, string>): string =>
  template
    .replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '')
    .replace(/\s{2,}/g, ' ')
    .trim();

const toVigente = (v: VersionRow): VersioneVigente => ({
  id: v.id,
  organ: v.organ,
  number: v.number,
  actDate: v.actDate,
  validFrom: v.validFrom,
  validTo: v.validTo,
  periodFrom: v.periodFrom,
  periodTo: v.periodTo,
});

const lastDay = (a: Incarico): string | null => {
  const byRevoke = a.revokedOn ? addDays(a.revokedOn, -1) : null;
  if (byRevoke && (!a.validTo || byRevoke < a.validTo)) return byRevoke;
  return a.validTo;
};

const roleName = (a: Incarico) => (a.role === 'altro' ? (a.roleLabel ?? 'altro') : ROLE_LABELS[a.role]);

/** Avvisi sugli incarichi attivi: scadenza entro 60 giorni, legame con un mandato concluso. */
function appointmentWarnings(attivi: Incarico[], ente: EnteSettings, d: string): string[] {
  const out: string[] = [];
  const limit = addDays(d, SCADENZA_GIORNI);
  for (const a of attivi) {
    const end = lastDay(a);
    if (end && end <= limit) out.push(`incarico di ${a.person} in scadenza il ${itDate(end)}`);
    if (a.tiedToMandate && ente.fineMandato && ente.fineMandato < d) {
      out.push(`incarico di ${a.person} legato al mandato concluso il ${itDate(ente.fineMandato)}: verificare la proroga o la nuova nomina`);
    }
  }
  return out;
}

interface Evaluated {
  item: ChecklistItem;
  version?: VersionRow;
  attivi?: Incarico[];
}

function evaluate(entry: CatalogEntry | null, source: SourceRow | undefined, livello: FonteLivello, input: ChecklistInput, d: string): Evaluated {
  const ente = input.ente!;
  const validity = entry?.validita ?? source!.validity;
  const avvisi: string[] = [];
  const item: ChecklistItem = {
    key: entry?.key ?? source!.catalogKey ?? source!.id,
    nome: entry?.nome ?? source!.name,
    area: entry?.area ?? source!.area,
    livello,
    stato: 'mancante',
    organo: entry?.organo[ente.tipo] ?? '',
    sourceId: source?.id ?? null,
    avvisi,
    dove: { ramo: entry?.at.ramo ?? AT_RAMO_ALTRI },
    ...(entry?.daVerificare ? { daVerificare: entry.daVerificare } : {}),
  };
  const rows = source ? input.versions.filter((v) => v.sourceId === source.id) : [];
  const setDove = (version?: VersionRow) => {
    const conLink = [...rows].filter((v) => v.atUrl).sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0];
    const url = source?.atUrl ?? version?.atUrl ?? conLink?.atUrl ?? ente.atRami?.[item.dove.ramo] ?? ente.atUrl;
    if (url) item.dove.url = url;
    else delete item.dove.url;
    if (source?.atUrl) item.dove.fonte = source.atUrl;
  };
  setDove();

  if (source?.notApplicableReason) {
    item.stato = 'non_applicabile';
    avvisi.push(source.notApplicableReason);
    return { item };
  }

  if (validity === 'incarico') {
    const r = incarichiStato(entry!, input.appointments, input.units, d);
    item.stato = r.stato;
    if (r.scoperte.length) {
      item.scoperte = r.scoperte;
      avvisi.push(`strutture senza titolare: ${r.scoperte.map((u) => u.name).join(', ')}`);
    }
    if (entry!.perStruttura && !input.units.length) avvisi.push('nessuna struttura organizzativa inserita');
    avvisi.push(...appointmentWarnings(r.attivi, ente, d));
    // Come per le altre voci: senza titolare, una voce non obbligatoria non è «mancante».
    if (item.stato === 'mancante' && livello !== 'obbligatorio') item.stato = 'facoltativa';
    return { item, attivi: r.attivi };
  }

  const published = (v: VersionRow) => !source!.textRequired || (!!v.documentVersionId && input.documentsPublished.has(v.documentVersionId));
  // Solo testi mancanti di versioni non ancora sostituite da una versione pubblicata.
  const superseded = (v: VersionRow) =>
    rows.some((o) => published(o) && o.periodFrom === v.periodFrom && o.validFrom > v.validFrom && o.validFrom <= d);
  if (rows.some((v) => v.validFrom <= d && !published(v) && !superseded(v))) avvisi.push('testo non pubblicato: caricare e pubblicare il testo collegato alla versione');
  const like = rows.map((v): VersionLike & { row: VersionRow } => ({
    id: v.id,
    periodoDa: v.periodFrom,
    periodoA: v.periodTo,
    validaDal: v.validFrom,
    validaAl: v.validTo,
    pubblicata: published(v),
    row: v,
  }));

  let version: VersionRow | undefined;
  if (validity === 'periodo') {
    const r = periodoVigente(like, d);
    item.stato = r.stato;
    version = r.version?.row;
    if (r.stato === 'continuita') {
      const year = Number(d.slice(0, 4));
      avvisi.push(
        entry?.key === 'bilancio_previsione'
          ? `esercizio provvisorio: bilancio ${year}-${year + 2} non approvato, vale il ${version!.periodFrom}-${version!.periodTo}`
          : `in continuità con ${version!.periodFrom}-${version!.periodTo}: manca la versione del periodo che inizia nel ${year}`,
      );
      if (entry?.key !== 'bilancio_previsione' && entry?.scadenza?.giorno && entry.scadenza.mese && deadline(entry, year) < d) {
        avvisi.push(`termine superato il ${itDate(deadline(entry, year))}`);
      }
    }
  } else if (validity === 'continua') {
    const r = continuaVigente(like, d);
    item.stato = r.stato;
    version = r.version?.row;
    if (r.stato === 'scaduta') avvisi.push(`ultima versione valida fino al ${itDate(version!.validTo!)}`);
  } else if (validity === 'atto_annuale' && entry) {
    const r = attoAnnualeVigente(entry, like, d);
    item.stato = r.stato;
    version = r.version?.row;
    if (r.avviso) avvisi.push(r.avviso);
  } else {
    // `atto` (e annuali propri): atti dell'esercizio di D, l'ultimo in evidenza.
    const year = Number(d.slice(0, 4));
    const atti = like.filter((v) => v.pubblicata && v.validaDal <= d && v.periodoDa === year).sort((a, b) => (a.validaDal < b.validaDal ? 1 : -1));
    item.stato = atti.length ? 'presente' : 'mancante';
    version = atti[0]?.row;
    if (atti.length > 1) avvisi.push(`${atti.length} atti nell'esercizio ${year}`);
  }
  if (version) {
    item.versione = toVigente(version);
    setDove(version);
    if (version.documentVersionId && input.documentsPublished.has(version.documentVersionId)) item.testoId = version.documentVersionId;
  }

  if (item.stato === 'mancante' && livello !== 'obbligatorio') {
    item.stato = 'facoltativa';
    const nota = entry?.regole[ente.tipo].nota;
    if (livello === 'condizionato' && nota) avvisi.push(`dovuta se: ${nota}`);
  }
  return { item, version };
}

function evaluateAll(input: ChecklistInput, d: string): Evaluated[] {
  const ente = input.ente!;
  const byKey = new Map(input.sources.filter((s) => s.catalogKey).map((s) => [s.catalogKey!, s]));
  const out: Evaluated[] = [];
  for (const entry of CATALOG) {
    const source = byKey.get(entry.key);
    const l = livelloPer(entry, ente.tipo, input.facts);
    if (l.livello === 'non_applicabile') {
      // Fonte caricata per una voce che il tipo di ente non prevede: resta visibile.
      if (!source) continue;
      const e = evaluate(entry, source, 'facoltativo', input, d);
      e.item.livello = 'non_applicabile';
      e.item.fuoriCatalogo = true;
      out.push(e);
      continue;
    }
    const e = evaluate(entry, source, l.livello, input, d);
    if (l.variante) e.item.variante = l.variante;
    if (l.avviso) e.item.avvisi.unshift(l.avviso);
    out.push(e);
  }
  // Fonti con una voce non più nel catalogo: restano visibili, fuori catalogo.
  const known = new Set(CATALOG.map((e) => e.key));
  for (const s of input.sources.filter((x) => x.catalogKey && !known.has(x.catalogKey))) {
    const e = evaluate(null, s, 'facoltativo', input, d);
    e.item.fuoriCatalogo = true;
    out.push(e);
  }
  for (const s of input.sources.filter((x) => !x.catalogKey)) {
    const e = evaluate(null, s, 'facoltativo', input, d);
    e.item.propria = true;
    out.push(e);
  }
  return out;
}

/** Prefisso degli avvisi sui documenti pubblicati non collegati: lavoro dell'admin, non per il modello. */
export const UNLINKED_PREFIX = 'Documento pubblicato non collegato a nessuna fonte: ';

export function buildChecklist(input: ChecklistInput, d: string): { items: ChecklistItem[]; avvisi: string[] } {
  if (!input.ente) return { items: [], avvisi: ["Impostare tipo e nome dell'ente"] };
  const avvisi = input.publishedUnlinked.map((doc) => `${UNLINKED_PREFIX}${doc.title}`);
  return { items: evaluateAll(input, d).map((e) => e.item), avvisi };
}

/**
 * Dall'atto di approvazione alla versione vigente, seguendo «sostituisce» all'indietro. Solo piani (`periodo`, stesso
 * periodo) e regolamenti (`continua`): negli atti annuali il collegamento è una sostituzione, non una modifica.
 * Ogni anello deve essere anteriore al successivo (così anche i cicli si interrompono).
 */
function chainOf(v: VersionRow, all: VersionRow[], validity: FonteValidita | undefined): VersionRow[] {
  if (validity !== 'periodo' && validity !== 'continua') return [v];
  const byId = new Map(all.map((x) => [x.id, x]));
  const chain = [v];
  for (let cur = v; cur.replacesId; ) {
    const prev = byId.get(cur.replacesId);
    if (!prev || prev.validFrom >= cur.validFrom || prev.periodFrom !== v.periodFrom || prev.periodTo !== v.periodTo) break;
    chain.unshift(prev);
    cur = prev;
  }
  return chain;
}

/** «deliberazione della Giunta n. 1 del …, n. 2 del … e deliberazione del Consiglio n. 3 del …»: organo ripetuto solo se cambia. */
function actList(acts: VersionRow[]): string {
  const parts = acts.map((a, i) => `${i > 0 && acts[i - 1]!.organ === a.organ ? '' : `${a.organ} `}n. ${a.number} del ${itDate(a.actDate)}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} e ${parts.at(-1)}` : parts[0]!;
}

/** Avviso al modello per una versione con estremi verificati ma senza testo pubblicato. */
export const TESTO_NON_CARICATO = 'testo non caricato: estremi verificati, contenuto non consultabile con gli strumenti';

const inVigore = (stato: FonteStato) => stato === 'presente' || stato === 'continuita';

export function buildVigenti(input: ChecklistInput, d: string, area?: FonteArea): { fonti: FonteVigente[]; incarichi: IncaricoVigente[] } {
  if (!input.ente) return { fonti: [], incarichi: [] };
  const byCatalog = new Map(CATALOG.map((e) => [e.key, e]));
  // Stessa valutazione senza l'obbligo del testo: gli estremi di una versione senza testo pubblicato
  // vanno comunque al modello (la checklist la segnala «mancante» per far caricare il testo).
  const senzaTesto = new Map(
    evaluateAll({ ...input, sources: input.sources.map((s) => ({ ...s, textRequired: false })) }, d).map((e) => [e.item.key, e]),
  );
  const fonti: FonteVigente[] = [];
  for (const evaluated of evaluateAll(input, d)) {
    const conTesto = !!evaluated.version && inVigore(evaluated.item.stato);
    const chosen = conTesto ? evaluated : senzaTesto.get(evaluated.item.key);
    if (!chosen?.version || !inVigore(chosen.item.stato)) continue;
    const { item, version } = chosen;
    const avvisi = conTesto ? item.avvisi : [...item.avvisi, TESTO_NON_CARICATO];
    if (area && item.area !== area) continue;
    const template = byCatalog.get(item.key)?.citazione ?? `{atto} n. {numero} del {data} di approvazione di «${item.nome}»`;
    const validity = byCatalog.get(item.key)?.validita ?? input.sources.find((s) => s.id === version.sourceId)?.validity;
    const [root, ...modifiche] = chainOf(version, input.versions, validity);
    const periodo = root.periodFrom ? (root.periodTo && root.periodTo !== root.periodFrom ? `${root.periodFrom}-${root.periodTo}` : String(root.periodFrom)) : '';
    const base = fill(template, { atto: root.organ, numero: root.number, data: itDate(root.actDate), periodo, esercizio: root.periodFrom ? String(root.periodFrom) : '' });
    fonti.push({
      key: item.key,
      nome: item.nome,
      area: item.area,
      stato: item.stato,
      versione: toVigente(version),
      citazione: modifiche.length ? `${base.replace(/ e successive modificazioni$/, '')}, e successive modifiche approvate con ${actList(modifiche)}` : base,
      avvisi,
    });
  }
  const units = new Map(input.units.map((u) => [u.id, u]));
  const incarichi = area && area !== 'incarichi' ? [] : input.appointments.filter((a) => activeAt(a, d)).map((a): IncaricoVigente => {
    const unit = a.orgUnitId ? units.get(a.orgUnitId) : undefined;
    const template = CATALOG.find((e) => e.ruoli?.includes(a.role))?.citazione ?? CATALOG.find((e) => e.key === 'rpct')!.citazione;
    return {
      ...a,
      struttura: unit?.name ?? null,
      citazione: fill(template, {
        atto: a.actType,
        numero: a.actNumber,
        data: itDate(a.actDate),
        ruolo: `${roleName(a)}${a.interim ? ' ad interim' : ''}`,
        struttura: unit ? `del settore «${unit.name}»` : '',
        persona: a.person,
      }),
    };
  });
  return { fonti, incarichi };
}
