// Tipi condivisi tra backend e frontend.

/** Risposta di GET /version del backend. */
export interface VersionInfo {
  version: string;
}

/** Stato del DB Tinn ripristinato da tinn-gateway (GET /tinn/info del backend). */
export interface TinnInfo {
  /** Data del file di backup sul server SFTP (ISO 8601), null se mai ripristinato. */
  backupDate: string | null;
  /** Momento del ripristino (ISO 8601), null se mai ripristinato. */
  restoredAt: string | null;
}

/** Ruolo dell'operatore, dai gruppi AD (LDAP_ADMIN_GROUP / LDAP_REQUIRED_GROUP). */
export type OperatorRole = 'admin' | 'user';

/** Contenuto del JWT operatore emesso da POST /auth/login. */
export interface JwtOperatorPayload {
  sub: string;
  username: string;
  displayName: string;
  role: OperatorRole;
  type: 'operator';
  iat?: number;
  exp?: number;
}

/** Risposta di POST /auth/login. */
export interface AuthResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  username: string;
  displayName: string;
  role: OperatorRole;
}

/** GET /llm/status: modello configurato e raggiungibilità dell'endpoint. */
export interface LlmStatus {
  provider: string;
  model: string;
  /** Host dell'endpoint (senza credenziali né percorso). */
  endpoint: string;
  reachable: boolean;
  /** Il modello configurato è tra quelli offerti dall'endpoint. */
  modelAvailable: boolean;
  /** Modello di embedding (LLM_EMBED_MODEL); vuoto = ricerca nelle norme solo full-text. */
  embedModel: string;
  error?: string;
}

/** Messaggio della conversazione con l'assistente (solo testo, lato utente). */
export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** Strumento usato dall'assistente per rispondere (mostrato all'operatore per trasparenza). */
export interface AssistantStep {
  tool: string;
  params: Record<string, unknown>;
  /** Righe restituite (assente se errore). */
  rows?: number;
  truncated?: boolean;
  error?: string;
}

/** POST /assistant/chat */
export interface AssistantChatResponse {
  reply: string;
  steps: AssistantStep[];
}

/** Token personale per i client MCP (mai il token in chiaro, tranne alla creazione). */
export interface ApiTokenInfo {
  id: string;
  name: string;
  /** Primi caratteri, per riconoscerlo. */
  prefix: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  /** Profilo di contesto degli strumenti norme; null = quello dell'assistente. */
  contextProfile: ContextProfile | null;
}

/** GET /tokens */
export interface ApiTokensResponse {
  /** Server MCP attivo (MCP_ENABLED). */
  mcpEnabled: boolean;
  /** URL dell'endpoint MCP da configurare nel client, vuoto se non impostato. */
  mcpUrl: string;
  maxDays: number;
  tokens: ApiTokenInfo[];
}

/** POST /tokens: il token in chiaro compare solo qui. */
export interface CreatedApiToken extends ApiTokenInfo {
  token: string;
}

/** Tipo di documento importato (leggi e regolamenti ora; modelli e atti tipo in seguito). */
export type DocumentKind = 'legge' | 'regolamento' | 'piano' | 'modello' | 'atto_tipo';
/** Attribuzione (CC BY 4.0) e avviso dei testi Normattiva: interfaccia e strumenti del modello. */
export const NORMATTIVA_NOTICE =
  'Fonte: Normattiva (Istituto Poligrafico e Zecca dello Stato), licenza CC BY 4.0. Testo non ufficiale e gratuito: fa fede la Gazzetta Ufficiale.';
/** Origine del testo: Normattiva (non ufficiale, fa fede la GU) o file caricato. */
export type DocumentSource = 'normattiva' | 'upload';

/**
 * Importo in formato italiano: 1.234,56 €. A mano e non con Intl: in it-IT
 * Intl non separa le migliaia sotto 10.000 (1234,56).
 */
export function formatEuro(value: number): string {
  const [int = '0', dec = '00'] = Math.abs(value).toFixed(2).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${value < 0 ? '-' : ''}${grouped},${dec} €`;
}

/** Versione di un documento (elenco nello storico). */
export interface NormaVersionInfo {
  id: string;
  status: 'draft' | 'published';
  /** AAAA-MM-GG; null nelle bozze non datate. */
  validFrom: string | null;
  createdAt: string;
  publishedAt: string | null;
}

/** GET /norme: documento con la versione vigente alla data. */
export interface NormaSummary {
  id: string;
  kind: DocumentKind;
  title: string;
  reference: string;
  source: DocumentSource;
  /** Versione vigente; null se il documento ha solo bozze (visibile solo agli admin). */
  versionId: string | null;
  validFrom: string | null;
  /** Bozza in attesa (solo per gli admin; anche su documenti in vigore). */
  draft: boolean;
  /** Senza versione vigente alla data: inizio della prima versione pubblicata successiva. */
  nextFrom?: string | null;
}

/** GET /norme/:id: testo vigente e storico (bozze solo per gli admin). */
export interface NormaDetail extends NormaSummary {
  markdown: string;
  versions: NormaVersionInfo[];
  /** Passaggi indicizzati della versione vigente e quanti hanno l'embedding del modello attuale. */
  chunks: number;
  embedded: number;
}

/** GET /norme/versioni/:id/testo: testo di una versione da leggere (bozze solo per gli admin). */
export interface NormaTesto {
  id: string;
  documentId: string;
  kind: DocumentKind;
  status: 'draft' | 'published';
  validFrom: string | null;
  title: string;
  reference: string;
  markdown: string;
  /** File caricato (GET /norme/versioni/:id/originale); null per i testi da Normattiva. */
  original: { name: string; type: string | null } | null;
}

/** Bozza (o versione) in revisione: GET/PUT /norme/versioni/:id, POST /norme/upload. */
export interface NormaDraft {
  id: string;
  documentId: string;
  kind: DocumentKind;
  status: 'draft' | 'published';
  validFrom: string | null;
  title: string;
  reference: string;
  markdown: string;
  /** Avvisi della conversione del file. */
  warnings: string[];
  /** Articoli riconosciuti nel Markdown («1», «2-bis»…), per il controllo prima di pubblicare. */
  articles: string[];
  /** Versione della fonte dell'ente a cui il testo è collegato: data di vigenza gestita da lì. */
  fonte: { sourceId: string; name: string; organ: string; number: string; actDate: string } | null;
}

/** POST /norme/versioni/:id/pubblica. Embedding calcolati dopo, in coda. */
export interface NormaPublishResult {
  versionId: string;
  chunks: number;
}

/** POST /norme/normattiva (202): legge ancora in coda verso Normattiva, il download prosegue. */
/** POST /norme/normattiva/aggiorna (202): leggi messe in coda per il controllo completo. */
export interface NormaSyncStarted {
  leggi: number;
}

export interface NormaQueued {
  stato: 'in_coda' | 'in_corso';
  /** Posizione in coda (1 = la prossima); null se il download è in corso. */
  posizione: number | null;
}

/** POST /norme/normattiva/aggiorna e controllo giornaliero. */
export interface NormaSyncResult {
  checked: number;
  updated: number;
  errors: { title: string; error: string }[];
}

/** GET /norme/cerca: passaggio di una norma vigente alla data. */
export interface NormaSearchHit {
  documentId: string;
  title: string;
  reference: string;
  kind: DocumentKind;
  source: DocumentSource;
  versionId: string;
  validFrom: string;
  heading: string;
  article: string | null;
  text: string;
  score: number;
  /**
   * Come è stato trovato: parole della domanda nel testo, vicinanza di significato, o entrambe. «alcune parole»:
   * nessun passaggio con tutte le parole, trovato con una parte (ripiego del full-text).
   */
  matchedBy: ('parole' | 'alcune parole' | 'significato')[];
  /** Parte del documento: corpo, allegato, norme transitorie (gli abrogati non escono mai). */
  scope: NormaScope;
  /** Etichetta dell'allegato («II.14»); null fuori dagli allegati. */
  annex: string | null;
}

export type NormaScope = 'corpo' | 'allegato' | 'transitorie' | 'abrogato';

/** Risultato della ricerca nelle norme: passaggi scelti e quello che è rimasto fuori. */
export interface NormaSearchResult {
  hits: NormaSearchHit[];
  /** Passaggi pertinenti (per parole) negli allegati e nelle norme transitorie non incluse. */
  excluded: { allegato: number; transitorie: number };
  /** Documenti con altri passaggi pertinenti oltre il limite per documento o il numero di risultati. */
  alsoIn: { documentId: string; title: string; reference: string; count: number }[];
}

/** Testo completo di un articolo vigente (strumento norme_articolo). */
export interface NormaArticle {
  documentId: string;
  title: string;
  reference: string;
  kind: DocumentKind;
  source: DocumentSource;
  validFrom: string;
  article: string;
  /** Etichetta dell'allegato dell'articolo; null = corpo del documento. */
  annex: string | null;
  /** Percorso dei titoli: «Capo II › Art. 12 – Incentivi». */
  heading: string;
  text: string;
  /** Avvisi sul testo restituito (es. altri articoli con lo stesso numero). */
  note?: string;
}

// ---------------------------------------------------------------- Fonti dell'ente

export type EnteTipo = 'comune' | 'provincia' | 'citta_metropolitana' | 'unione_comuni';
export const ENTE_TIPI: EnteTipo[] = ['comune', 'provincia', 'citta_metropolitana', 'unione_comuni'];

// ---------------------------------------------------------------- Catalogo delle leggi

/** Aree di materia del catalogo delle leggi. */
export type LawArea =
  | 'ordinamento'
  | 'contabilita'
  | 'personale'
  | 'contratti'
  | 'trasparenza'
  | 'digitale'
  | 'procedimento'
  | 'tributi'
  | 'urbanistica'
  | 'ambiente'
  | 'polizia'
  | 'sociale'
  | 'istruzione'
  | 'cultura'
  | 'commercio'
  | 'protezione_civile'
  | 'mobilita'
  | 'patrimonio'
  | 'partecipate'
  | 'elezioni';

export const LAW_AREAS: { value: LawArea; label: string }[] = [
  { value: 'ordinamento', label: 'Ordinamento' },
  { value: 'contabilita', label: 'Contabilità e bilancio' },
  { value: 'personale', label: 'Personale' },
  { value: 'contratti', label: 'Contratti pubblici' },
  { value: 'trasparenza', label: 'Trasparenza e anticorruzione' },
  { value: 'digitale', label: 'Digitale e privacy' },
  { value: 'procedimento', label: 'Procedimento' },
  { value: 'tributi', label: 'Tributi ed entrate' },
  { value: 'urbanistica', label: 'Urbanistica ed edilizia' },
  { value: 'ambiente', label: 'Ambiente' },
  { value: 'polizia', label: 'Polizia locale e sicurezza' },
  { value: 'sociale', label: 'Servizi sociali' },
  { value: 'istruzione', label: 'Istruzione' },
  { value: 'cultura', label: 'Cultura e turismo' },
  { value: 'commercio', label: 'Commercio e attività produttive' },
  { value: 'protezione_civile', label: 'Protezione civile' },
  { value: 'mobilita', label: 'Mobilità e trasporti' },
  { value: 'patrimonio', label: 'Patrimonio' },
  { value: 'partecipate', label: 'Società partecipate' },
  { value: 'elezioni', label: 'Elezioni e anagrafe' },
];

/** Voce del catalogo: legge statale vigente utile agli enti locali. */
export interface LawCatalogEntry {
  /** Chiave stabile: tipo-numero-anno (`dlgs-36-2023`), alias solo per TUEL e codice civile. */
  key: string;
  urn: string;
  /** «D.Lgs. 36/2023». */
  estremi: string;
  /** Titolo breve, ≤ 80 caratteri. */
  titolo: string;
  aree: LawArea[];
  /** Tipi di ente per cui la legge è di base (scaricata in automatico). */
  enti: EnteTipo[];
}

/** Stato di una voce del catalogo leggi nella pagina admin. */
export type CatalogLawStatus = 'presente' | 'in_coda' | 'in_corso' | 'errore' | 'mancante' | 'abrogata' | 'archiviata';

export interface CatalogLaw {
  key: string;
  estremi: string;
  titolo: string;
  aree: LawArea[];
  urn: string;
  stato: CatalogLawStatus;
  /** Ultimo errore del download (stato «errore»). */
  errore: string | null;
  documentId: string | null;
}

/** GET /norme/catalogo. */
export interface CatalogResponse {
  /** null = tipo di ente non impostato: tutto il catalogo. */
  enteTipo: EnteTipo | null;
  voci: CatalogLaw[];
  /** Leggi fuori catalogo scaricate dall'assistente (non archiviate). */
  scaricateDallAssistente: { documentId: string; estremi: string; titolo: string; creato: string }[];
  coda: Record<'in_coda' | 'in_corso' | 'errore', number>;
}

/** Come cambia nel tempo una fonte: per periodo, a vigenza continua, un atto per esercizio, atti liberi, incarichi. */
export type FonteValidita = 'periodo' | 'continua' | 'atto_annuale' | 'atto' | 'incarico';
export type FonteArea = 'statuto_regolamenti' | 'organizzazione' | 'bilancio' | 'performance' | 'incarichi';
export const FONTE_AREE: FonteArea[] = ['statuto_regolamenti', 'organizzazione', 'bilancio', 'performance', 'incarichi'];
export type FonteLivello = 'obbligatorio' | 'condizionato' | 'facoltativo' | 'non_applicabile';
export type FonteStato = 'presente' | 'continuita' | 'mancante' | 'scaduta' | 'non_applicabile' | 'facoltativa';

export type AppointmentRole =
  | 'dirigente'
  | 'responsabile_servizio'
  | 'eq'
  | 'segretario'
  | 'vicesegretario'
  | 'rpct'
  | 'rtd'
  | 'dpo'
  | 'datore_lavoro'
  | 'gestore_antiriciclaggio'
  | 'responsabile_conservazione'
  | 'oiv_ndv'
  | 'revisore'
  | 'altro';

/** Soglia su un dato dell'ente: il confronto è esplicito perché le norme dicono «fino a» o «inferiore a». */
export interface FonteSoglia {
  campo: 'popolazione' | 'dipendenti';
  operatore: '<' | '<=' | '>=' | '>';
  valore: number;
}

/** Livello per un tipo di ente; con `condizione`: se vera vale `livello`, altrimenti `altrimenti`. */
export interface RegolaEnte {
  livello: FonteLivello;
  condizione?: FonteSoglia & { altrimenti: FonteLivello };
  nota?: string;
}

/** Scadenza a giorno/mese fisso; `anno` relativo all'inizio del periodo o all'esercizio (-1, 0, +1). */
export interface FonteScadenza {
  testo: string;
  giorno?: number;
  mese?: number;
  anno?: number;
}

export interface CatalogEntry {
  key: string;
  nome: string;
  area: FonteArea;
  validita: FonteValidita;
  /** Durata del periodo in anni (solo `periodo`). */
  periodoAnni?: 1 | 3;
  regole: Record<EnteTipo, RegolaEnte>;
  /** Forma variante dovuta sotto una soglia (DUP semplificato, PIAO semplificato, revisore unico). */
  variante?: FonteSoglia & { testo: string };
  /** Atto tipico con cui si adotta, per tipo di ente (es. «deliberazione del Consiglio comunale»). */
  organo: Record<EnteTipo, string>;
  scadenza?: FonteScadenza;
  testo: 'richiesto' | 'no';
  /** Dove cercarlo in Amministrazione Trasparente. */
  at: { ramo: string; nota?: string };
  /** Modello di citazione: {atto} {numero} {data} {periodo} {esercizio} {persona} {struttura}. */
  citazione: string;
  base: string;
  /** Punti non verificati sulle fonti primarie. */
  daVerificare?: string;
  /** Solo `incarico`: ruoli che soddisfano la voce. */
  ruoli?: AppointmentRole[];
  /** Solo `incarico`: un incarico attivo per ogni struttura attiva. */
  perStruttura?: boolean;
}

/** Ramo di Amministrazione Trasparente delle fonti proprie dell'ente (fuori catalogo). */
export const AT_RAMO_ALTRI = 'Altri contenuti › Dati ulteriori';

/** app_settings «ente». */
export interface EnteSettings {
  tipo: EnteTipo;
  nome: string;
  /** Home di Amministrazione Trasparente dell'ente. */
  atUrl: string | null;
  /** Pagina di ogni ramo di Amministrazione Trasparente del catalogo (ramo → indirizzo), per «dove cercarlo». */
  atRami?: Record<string, string>;
  /** Fine del mandato degli organi (incarichi legati al mandato). */
  fineMandato: string | null;
}

export interface EntityFactInfo {
  id: string;
  asOf: string;
  population: number | null;
  employees: number | null;
  source: string;
}

/** GET /fonti/ente */
export interface EnteResponse {
  configurato: boolean;
  ente: EnteSettings | null;
  dati: EntityFactInfo[];
}

export interface OrgUnitInfo {
  id: string;
  code: string;
  name: string;
  validFrom: string;
  validTo: string | null;
}

/** GET /fonti/catalogo: voce con il livello per l'ente alla data (null se l'ente non è impostato). */
export interface CatalogoItem extends CatalogEntry {
  livello: FonteLivello | null;
  /** Testo della forma semplificata che si applica all'ente (`variante.testo`). */
  varianteApplicata?: string;
  avviso?: string;
}

/** GET /fonti: fonte dell'ente (voce del catalogo o propria). */
export interface Fonte {
  id: string;
  catalogKey: string | null;
  name: string;
  area: FonteArea;
  validity: FonteValidita;
  textRequired: boolean;
  notApplicableReason: string | null;
  atUrl: string | null;
  documentId: string | null;
  /** Documento collegato archiviato: testo non più usato, da scollegare. */
  documentArchived: boolean;
  versionCount: number;
}

/** Versione di una fonte: estremi dell'atto e validità. */
export interface FonteVersione {
  id: string;
  sourceId: string;
  periodFrom: number | null;
  periodTo: number | null;
  organ: string;
  number: string;
  register: 'generale' | 'settore';
  registerUnit: string | null;
  actDate: string;
  executiveDate: string | null;
  validFrom: string;
  validTo: string | null;
  subject: string;
  atUrl: string | null;
  documentVersionId: string | null;
  /** Stato della versione di documento collegata (`published` / `draft`), null se nessuna. */
  documentVersionStatus: string | null;
  replacesId: string | null;
  notes: string;
}

/** Ruoli coperti per struttura: un solo titolare non interim per struttura alla volta. */
export const RUOLI_PER_STRUTTURA: AppointmentRole[] = ['dirigente', 'responsabile_servizio'];
/** Ruoli con un solo titolare non interim nell'ente alla volta. */
export const RUOLI_UNICI: AppointmentRole[] = [
  'segretario',
  'vicesegretario',
  'rpct',
  'rtd',
  'dpo',
  'datore_lavoro',
  'gestore_antiriciclaggio',
  'responsabile_conservazione',
];

/** Incarico di una persona con l'atto di conferimento. */
export interface Incarico {
  id: string;
  role: AppointmentRole;
  roleLabel: string | null;
  person: string;
  orgUnitId: string | null;
  interim: boolean;
  actType: string;
  actNumber: string;
  actDate: string;
  validFrom: string;
  validTo: string | null;
  tiedToMandate: boolean;
  revokedOn: string | null;
  revokedByAct: string | null;
  notes: string;
}

/** Estremi essenziali della versione vigente di una fonte. */
export interface VersioneVigente {
  id: string;
  organ: string;
  number: string;
  actDate: string;
  validFrom: string;
  validTo: string | null;
  periodFrom: number | null;
  periodTo: number | null;
}

/** Voce della checklist delle fonti alla data. */
export interface ChecklistItem {
  /** Chiave del catalogo, o id della fonte per le fonti proprie. */
  key: string;
  nome: string;
  area: FonteArea;
  livello: FonteLivello;
  stato: FonteStato;
  organo: string;
  sourceId: string | null;
  versione?: VersioneVigente;
  /** Strutture attive senza dirigente o responsabile. */
  scoperte?: OrgUnitInfo[];
  variante?: string;
  avvisi: string[];
  /** Ramo di Amministrazione Trasparente e pagina: fonte, versione, ramo dell'ente o home, in quest'ordine. */
  dove: { ramo: string; url?: string; /** Link scelto sulla fonte (modificabile dall'admin). */ fonte?: string };
  /** Versione di documento pubblicata della versione in vigore: GET /norme/versioni/:id/testo. */
  testoId?: string;
  daVerificare?: string;
  /** Fonte caricata per una voce che il tipo di ente non prevede (cambio del tipo). */
  fuoriCatalogo?: boolean;
  /** Fonte propria dell'ente, fuori dal catalogo. */
  propria?: boolean;
}

/** GET /fonti/checklist */
export interface ChecklistResponse {
  data: string;
  ente: EnteSettings | null;
  items: ChecklistItem[];
  avvisi: string[];
}

export interface FonteVigente {
  key: string;
  nome: string;
  area: FonteArea;
  stato: FonteStato;
  versione: VersioneVigente;
  /** Estremi pronti per le premesse di un atto. */
  citazione: string;
  avvisi: string[];
}

export interface IncaricoVigente extends Incarico {
  struttura: string | null;
  citazione: string;
}

/** GET /fonti/vigenti */
export interface VigentiResponse {
  data: string;
  fonti: FonteVigente[];
  incarichi: IncaricoVigente[];
}

// ---------------------------------------------------------------- contesto degli strumenti norme

/** Quanto testo delle norme arriva al modello: dipende dalla sua finestra di contesto. */
export type ContextPreset = 'piccolo' | 'medio' | 'grande' | 'personalizzato';

export interface ContextProfile {
  preset: ContextPreset;
  /** Caratteri massimi di una risposta di uno strumento norme. */
  maxChars: number;
  /** Passaggi restituiti da norme_cerca. */
  results: number;
  /** Caratteri dell'estratto di ciascun passaggio. */
  excerptChars: number;
  /** Passaggi massimi dalla stessa legge in una ricerca. */
  perDocument: number;
  /** Passaggi massimi trovati solo per significato (senza le parole cercate). */
  meaningOnly: number;
  /** Caratteri di conversazione inviati al modello; oltre, i messaggi vecchi vanno nel riassunto. */
  historyChars: number;
}

export type ContextValues = Omit<ContextProfile, 'preset'>;

export const CONTEXT_PRESETS: Record<Exclude<ContextPreset, 'personalizzato'>, ContextProfile> = {
  piccolo: { preset: 'piccolo', maxChars: 4000, results: 4, excerptChars: 500, perDocument: 2, meaningOnly: 1, historyChars: 8000 },
  medio: { preset: 'medio', maxChars: 6000, results: 5, excerptChars: 700, perDocument: 2, meaningOnly: 2, historyChars: 24000 },
  grande: { preset: 'grande', maxChars: 15000, results: 8, excerptChars: 1500, perDocument: 3, meaningOnly: 3, historyChars: 100000 },
};

export const CONTEXT_LIMITS: Record<keyof ContextValues, [number, number]> = {
  maxChars: [2000, 15000],
  results: [1, 10],
  excerptChars: [200, 1500],
  perDocument: [1, 10],
  meaningOnly: [0, 10],
  historyChars: [4000, 400000],
};

export const DEFAULT_CONTEXT_PROFILE: ContextProfile = CONTEXT_PRESETS.medio;

/** Profilo valido da qualsiasi valore salvato o ricevuto: mai eccezioni, nel dubbio il predefinito. */
export function normalizeContextProfile(v: unknown): ContextProfile {
  if (!v || typeof v !== 'object') return { ...DEFAULT_CONTEXT_PROFILE };
  const o = v as Record<string, unknown>;
  if (o['preset'] === 'piccolo' || o['preset'] === 'medio' || o['preset'] === 'grande') return { ...CONTEXT_PRESETS[o['preset']] };
  if (o['preset'] !== 'personalizzato') return { ...DEFAULT_CONTEXT_PROFILE };
  const out: ContextProfile = { ...DEFAULT_CONTEXT_PROFILE, preset: 'personalizzato' };
  for (const key of Object.keys(CONTEXT_LIMITS) as (keyof ContextValues)[]) {
    const raw = o[key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const [min, max] = CONTEXT_LIMITS[key];
    out[key] = Math.min(max, Math.max(min, Math.round(raw)));
  }
  return out;
}

/** Paragrafo di un RTF caricato (docgen /rtf/paragrafi): testo con segnaposto ⟦k: …⟧ dei campi protetti. */
export interface RtfParagraph {
  n: number;
  testo: string;
  /** false: formattazione su più paragrafi, il paragrafo si legge ma non si modifica. */
  modificabile: boolean;
}

/** Modifica di un paragrafo: `n` riferito allo stato dopo le modifiche precedenti (inserisci_dopo 0 = in testa). */
export interface RtfEdit {
  op: 'sostituisci' | 'inserisci_dopo' | 'elimina';
  n: number;
  testo?: string;
}

// ---------------------------------------------------------------- conversazioni dell'assistente

export type AttivitaAtto = 'scrivere' | 'revisionare' | 'parere';
export type TipoAtto = 'determina' | 'delibera' | 'ordinanza' | 'regolamento' | 'bando' | 'capitolato' | 'altro';

export interface IntervistaDocumento {
  tipo: TipoAtto;
  /** Solo per `altro`: come l'operatore chiama il documento. */
  tipoLibero?: string;
}

/** Risposte dell'intervista iniziale: cosa fare e su quali documenti. */
export interface Intervista {
  azione: AttivitaAtto;
  documenti: IntervistaDocumento[];
}

/** `chat`: chat classica (allegati in sola lettura); `atto`: conversazione nata dall'intervista. */
export type TipoConversazione = 'chat' | 'atto';

/** Titolo di una chat prima che il modello ne proponga uno. */
export const CHAT_TITLE_PLACEHOLDER = 'Nuova conversazione';

export interface ConversationSummary {
  id: string;
  tipo: TipoConversazione;
  titolo: string;
  fissata: boolean;
  ultimaAttivita: string;
}

export interface ConversationDocumentInfo {
  numero: number;
  tipo: TipoAtto;
  tipoLibero: string | null;
  azione: AttivitaAtto;
  formato: 'rtf' | 'markdown';
  nomeFile: string | null;
  paragrafi: number;
  /** Modifiche nel registro (annullabili). */
  modifiche: number;
  revisioneApprovata: boolean;
}

/** Modifica a un documento fatta dall'assistente, mostrata sotto la risposta. */
export interface DocumentChange {
  documento: number;
  op: RtfEdit['op'];
  n: number;
  prima: string;
  dopo: string;
}

/** Una chiamata al modello in un giro dell'assistente; token null se il server non li dichiara. */
export interface LlmCallInfo {
  durataMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
  /** Parte di completionTokens spesa nel ragionamento. */
  reasoningTokens: number | null;
  /** stop, length (limite di token raggiunto), tool_calls… */
  fine: string | null;
}

/** Una chiamata al modello in un giro: `info` null finché è in corso. */
/** Messaggio mandato al modello in una chiamata (debug). */
export interface PromptMessage {
  ruolo: 'system' | 'user' | 'assistant' | 'tool';
  testo: string;
  /** Strumenti chiesti dal modello in quel messaggio (ruolo assistant). */
  chiamate?: { nome: string; parametri: Record<string, unknown> }[];
}

/** Richiesta completa mandata al modello in una chiamata: salvata solo con LLM_SAVE_PROMPTS (dev, debug). */
export interface PromptSnapshot {
  messaggi: PromptMessage[];
  /** Nomi degli strumenti offerti. */
  strumenti: string[];
  /** Ragionamento chiesto (true/false) o lasciato al server (null). */
  ragionamento: boolean | null;
  toolChoice: 'none' | null;
}

export interface RunCall {
  info: LlmCallInfo | null;
  ragionamento: string;
  /** Solo con LLM_SAVE_PROMPTS: cosa è stato mandato al modello. Mai sul canale live (pesante). */
  prompt?: PromptSnapshot;
  /** Chiamata di revisione critica della bozza (il testo a video era la bozza). */
  revisione?: boolean;
}

export type RunStato = 'in_corso' | 'finito' | 'interrotto' | 'errore';

/** Un giro dell'assistente (domanda → risposta), salvato sul server con ragionamento e passi. */
export interface AssistantRun {
  id: string;
  stato: RunStato;
  /** Testo mandato al modello (più messaggi in coda uniti). */
  domanda: string;
  inizio: string;
  fine: string | null;
  passi: { strumento: string; parametri: Record<string, unknown> }[];
  /** Testo scritto finora (l'ultima stesura). */
  testo: string;
  /** L'ultima, se `info` è null, è quella in corso. */
  chiamate: RunCall[];
  errore: string | null;
  /** Risposta salvata del giro. */
  messaggioId: string | null;
}

/** Giro senza risposta salvata (errore): mostrato nella conversazione con il suo dettaglio. */
export interface RunSummary {
  id: string;
  stato: RunStato;
  domanda: string;
  inizio: string;
  errore: string | null;
}

/** Messaggio dell'operatore in attesa: parte quando il modello è libero. */
export interface QueuedMessage {
  id: string;
  testo: string;
  creato: string;
}

/**
 * Eventi del giro (SSE, una riga `data:` JSON per evento): `POST …/messaggi/stream` e il canale `GET …/live`,
 * che all'apertura manda `coda` e, se un giro è in corso, `giro` con lo stato completo.
 */
export type AssistantStreamEvent =
  | { tipo: 'passo'; strumento: string; parametri: Record<string, unknown> }
  | { tipo: 'testo'; delta: string }
  /** Il testo mostrato finora era una bozza: si riparte da capo. */
  | { tipo: 'ricomincia' }
  /** Ragionamento del modello man mano (salvato nel giro). */
  | { tipo: 'ragionamento'; delta: string }
  /** Richiesta della chiamata che parte (solo con LLM_SAVE_PROMPTS; salvata nel giro, non trasmessa). */
  | { tipo: 'prompt'; prompt: PromptSnapshot }
  /** La bozza scritta passa alla revisione critica: la prossima chiamata la ricontrolla. */
  | { tipo: 'revisione' }
  /** Fine di una chiamata al modello: token e durata. */
  | { tipo: 'chiamata'; chiamata: LlmCallInfo }
  | { tipo: 'fine'; messaggio: ConversationMessage }
  | { tipo: 'errore'; messaggio: string }
  /** Inizio di un giro o stato completo di quello in corso (canale live). */
  | { tipo: 'giro'; giro: AssistantRun }
  /** Messaggi in coda, a ogni cambiamento. */
  | { tipo: 'coda'; coda: QueuedMessage[] };

/** Applica un evento al giro (server e interfaccia tengono lo stesso stato). */
export function applyRunEvent(r: AssistantRun, e: AssistantStreamEvent): AssistantRun {
  const current = (f: (c: RunCall) => RunCall): RunCall[] => {
    const calls = r.chiamate.length ? r.chiamate : [{ info: null, ragionamento: '' }];
    const last = calls[calls.length - 1]!;
    // Dopo l'inizio della revisione anche le chiamate che seguono gli strumenti sono di revisione.
    const next: RunCall = last.revisione ? { info: null, ragionamento: '', revisione: true } : { info: null, ragionamento: '' };
    return last.info ? [...calls, f(next)] : [...calls.slice(0, -1), f(last)];
  };
  switch (e.tipo) {
    case 'passo':
      return { ...r, passi: [...r.passi, { strumento: e.strumento, parametri: e.parametri }] };
    case 'testo':
      return { ...r, testo: r.testo + e.delta };
    case 'ricomincia':
      return { ...r, testo: '' };
    case 'ragionamento':
      return { ...r, chiamate: current((c) => ({ ...c, ragionamento: c.ragionamento + e.delta })) };
    case 'chiamata':
      return { ...r, chiamate: current((c) => ({ ...c, info: e.chiamata })) };
    case 'prompt':
      return { ...r, chiamate: current((c) => ({ ...c, prompt: e.prompt })) };
    case 'revisione': {
      // La chiamata della bozza è finita: si apre quella di revisione (o si marca quella già aperta).
      const last = r.chiamate[r.chiamate.length - 1];
      const chiamate = last && !last.info ? [...r.chiamate.slice(0, -1), { ...last, revisione: true }] : [...r.chiamate, { info: null, ragionamento: '', revisione: true }];
      return { ...r, chiamate };
    }
    default:
      return r;
  }
}

/** Giro senza i prompt (canale live: si leggono dal dettaglio del giro). */
export function withoutPrompts(r: AssistantRun): AssistantRun {
  return { ...r, chiamate: r.chiamate.map(({ prompt: _prompt, ...c }) => c) };
}

export interface ConversationMessage {
  id: string;
  ruolo: 'user' | 'assistant';
  contenuto: string;
  steps: AssistantStep[];
  modifiche: DocumentChange[];
  /** Chiamate al modello della risposta (vuoto per le domande e i messaggi precedenti). */
  uso: LlmCallInfo[];
  /** Giro che ha prodotto la risposta (dettaglio con il ragionamento); null per domande e risposte precedenti. */
  giroId: string | null;
  creato: string;
}

export interface ConversationDetail extends ConversationSummary {
  /** null per le chat. */
  intervista: Intervista | null;
  /** Messaggio in scrittura, non ancora inviato (salvato man mano; '' se nessuno). */
  bozza: string;
  messaggi: ConversationMessage[];
  documenti: ConversationDocumentInfo[];
  coda: QueuedMessage[];
  /** Giri finiti in errore, senza risposta (in ordine di inizio). */
  giriFalliti: RunSummary[];
}

/** Mesi di conservazione delle conversazioni non fissate (dall'ultima attività). */
export interface RetentionSettings {
  mesi: number;
}

export const RETENTION_LIMITS: [number, number] = [1, 36];
export const DEFAULT_RETENTION: RetentionSettings = { mesi: 6 };

export function normalizeRetention(v: unknown): RetentionSettings {
  const raw = v && typeof v === 'object' ? (v as Record<string, unknown>)['mesi'] : undefined;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return { ...DEFAULT_RETENTION };
  const [min, max] = RETENTION_LIMITS;
  return { mesi: Math.min(max, Math.max(min, Math.round(raw))) };
}

/** Nota dell'ente su un capitolo Tinn (fonte di contesto): aggiunta in automatico ai risultati Tinn che lo citano. */
export interface NotaCapitolo {
  id: string;
  /** S spesa, E entrata. */
  tipo: 'S' | 'E';
  capitolo: number;
  /** null = tutti gli articoli. */
  articolo: number | null;
  testo: string;
  validFrom: string;
  validTo: string | null;
  createdBy: string;
  updatedBy: string | null;
}

/** Esito dell'anteprima o dell'import della configurazione dell'ente (POST /fonti/configurazione). */
export interface ConfigurazioneRiepilogo {
  esportato: string;
  migrazione: string;
  /** Righe per tabella: settings, entityFacts, orgUnits, appointments, chapterNotes, documents, documentVersions, sources, sourceVersions. */
  conteggi: Record<string, number>;
  /** Leggi Normattiva aggiunte a mano, rimesse in coda di download. */
  leggi: number;
  avvisi: string[];
  applicato: boolean;
}
