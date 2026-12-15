import type {
  ConfigurazioneRiepilogo,
  ApiTokenInfo,
  ApiTokensResponse,
  AuthResponse,
  CatalogoItem,
  ContextProfile,
  ChecklistResponse,
  CreatedApiToken,
  DocumentKind,
  EnteResponse,
  EnteSettings,
  EntityFactInfo,
  Fonte,
  FonteArea,
  FonteValidita,
  FonteVersione,
  Incarico,
  NotaCapitolo,
  OrgUnitInfo,
  LlmStatus,
  NormaDetail,
  NormaTesto,
  NormaDraft,
  NormaPublishResult,
  NormaSearchResult,
  NormaSummary,
  TinnInfo,
  VersionInfo,
  CatalogResponse,
  ConversationDetail,
  ConversationDocumentInfo,
  AssistantRun,
  AssistantStreamEvent,
  QueuedMessage,
  ConversationMessage,
  ConversationSummary,
  Intervista,
  RetentionSettings,
  TipoAtto,
  TipoConversazione,
  AttivitaAtto,
  NormaQueued,
  NormaSyncStarted,
} from '@attipa/shared-types';
import type { AppointmentDtoBody, VersionDto } from './fonti-format';
import type { DraftPatch } from './norme-format';
import { clearSession, loadSession } from './session';

export function apiBase(config: Window['__ATTIPA_CONFIG__']): string {
  return (config?.apiBase || '/api').replace(/\/+$/, '');
}

/** Evento lanciato quando il backend rifiuta il token (scaduto o revocato): si torna al login. */
export const SESSION_EXPIRED_EVENT = 'attipa:session-expired';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string | string[] };
    if (Array.isArray(body.message)) return body.message.join(', ');
    if (body.message) return body.message;
  } catch {
    // corpo non JSON
  }
  return `HTTP ${res.status}`;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const session = loadSession(localStorage);
  const headers = new Headers(init.headers);
  if (session) headers.set('Authorization', `Bearer ${session.token}`);
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const res = await fetch(`${apiBase(window.__ATTIPA_CONFIG__)}${path}`, { ...init, headers });
  if (res.status === 401 && session) {
    clearSession(localStorage);
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  if (!res.ok) throw new ApiError(res.status, await errorMessage(res));
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const getVersion = () => request<VersionInfo>('/version');
export const getTinnInfo = () => request<TinnInfo>('/tinn/info');
export const getLlmStatus = () => request<LlmStatus>('/llm/status');

// ---------------------------------------------------------------- conversazioni dell'assistente

const conv = (id: string) => `/assistant/conversazioni/${encodeURIComponent(id)}`;
const docPath = (id: string, numero: number) => `${conv(id)}/documenti/${numero}`;
const fileForm = (fields: Record<string, string | undefined>, file?: File | null): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) f.append(k, v);
  if (file) f.append('file', file, file.name);
  return f;
};

export const listConversations = (tipo: TipoConversazione) => request<ConversationSummary[]>(`/assistant/conversazioni?tipo=${tipo}`);
export const createChat = () => request<ConversationDetail>('/assistant/conversazioni', { method: 'POST', body: JSON.stringify({ tipo: 'chat' }) });
export const convertToAct = (id: string, intervista: Intervista) =>
  request<ConversationDetail>(`${conv(id)}/atto`, { method: 'POST', body: JSON.stringify({ intervista }) });
export const createConversation = (intervista: Intervista) =>
  request<ConversationDetail>('/assistant/conversazioni', { method: 'POST', body: JSON.stringify({ intervista }) });
export const getConversation = (id: string) => request<ConversationDetail>(conv(id));
export const updateConversation = (id: string, p: { titolo?: string; fissata?: boolean }) =>
  request<ConversationSummary>(conv(id), { method: 'PATCH', body: JSON.stringify(p) });
export const deleteConversation = (id: string) => request<void>(conv(id), { method: 'DELETE' });
/** Messaggio in scrittura (salvato man mano). */
export const saveDraft = (id: string, testo: string) => request<void>(`${conv(id)}/bozza`, { method: 'PUT', body: JSON.stringify({ testo }) });
export const interruptConversation = (id: string) => request<void>(`${conv(id)}/interrompi`, { method: 'POST' });
/** POST/GET con risposta SSE: errori prima dello stream (401, 404, 409…) come `request`. */
async function openStream(path: string, init: RequestInit): Promise<ReadableStreamDefaultReader<Uint8Array>> {
  const session = loadSession(localStorage);
  const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' });
  if (session) headers.set('Authorization', `Bearer ${session.token}`);
  const res = await fetch(`${apiBase(window.__ATTIPA_CONFIG__)}${path}`, { ...init, headers });
  if (res.status === 401 && session) {
    clearSession(localStorage);
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  if (!res.ok) throw new ApiError(res.status, await errorMessage(res));
  if (!res.body) throw new Error('Risposta vuota');
  return res.body.getReader();
}

/** Legge eventi SSE fino alla chiusura; i commenti (`: ping`) si ignorano. Un blocco finale senza riga vuota è troncato. */
async function readEvents(reader: ReadableStreamDefaultReader<Uint8Array>, onEvent: (e: AssistantStreamEvent) => void): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = '';
  const handle = (block: string) => {
    const data = block
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .join('');
    if (data) onEvent(JSON.parse(data) as AssistantStreamEvent);
  };
  for (;;) {
    const { value, done: end } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    let i: number;
    buffer = buffer.replace(/\r\n/g, '\n');
    while ((i = buffer.indexOf('\n\n')) >= 0) {
      handle(buffer.slice(0, i));
      buffer = buffer.slice(i + 2);
    }
    if (end) break;
  }
}

/**
 * Messaggio con risposta in streaming (SSE su POST): `onEvent` riceve passi, testo, «ricomincia»; restituisce il
 * messaggio salvato. Errori prima dello stream (409…) come `request`; evento `errore` → Error.
 */
export async function sendMessageStream(id: string, testo: string, onEvent: (e: AssistantStreamEvent) => void): Promise<ConversationMessage> {
  const reader = await openStream(`${conv(id)}/messaggi/stream`, { method: 'POST', body: JSON.stringify({ testo }) });
  let done: ConversationMessage | null = null;
  await readEvents(reader, (e) => {
    if (e.tipo === 'fine') done = e.messaggio;
    else if (e.tipo === 'errore') throw new Error(e.messaggio);
    else onEvent(e);
  });
  if (!done) throw new Error('Risposta interrotta');
  return done;
}

/**
 * Canale live della conversazione: coda, giro in corso, i suoi eventi e quelli dei giri successivi (anche `fine` ed
 * `errore`, che qui non chiudono). Termina quando il server chiude o `signal` interrompe.
 */
export async function followConversation(id: string, onEvent: (e: AssistantStreamEvent) => void, signal: AbortSignal): Promise<void> {
  await readEvents(await openStream(`${conv(id)}/live`, { signal }), onEvent);
}

/** Messaggio in coda sul server: parte appena il modello è libero. */
export const enqueueMessage = (id: string, testo: string) => request<QueuedMessage>(`${conv(id)}/coda`, { method: 'POST', body: JSON.stringify({ testo }) });
export const dequeueMessage = (id: string, itemId: string) => request<void>(`${conv(id)}/coda/${itemId}`, { method: 'DELETE' });
/** Interrompe la risposta in corso e manda la coda (o la manda subito se il modello è libero). */
export const sendQueueNow = (id: string) => request<void>(`${conv(id)}/coda/invia-subito`, { method: 'POST' });
/** Giro dell'assistente con il ragionamento completo. */
export const getRun = (id: string, giroId: string) => request<AssistantRun>(`${conv(id)}/giri/${giroId}`);

/** Passo in corso, leggibile: «strumento: PARAM=valore, …», al più 120 caratteri. */
export function stepText(e: { strumento: string; parametri: Record<string, unknown> }): string {
  const params = Object.entries(e.parametri)
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(', ');
  const t = params ? `${e.strumento}: ${params}` : e.strumento;
  return t.length > 120 ? `${t.slice(0, 119)}…` : t;
}

export const addDocument = (id: string, d: { tipo: TipoAtto; tipoLibero?: string; azione: AttivitaAtto; file?: File | null }) =>
  request<ConversationDocumentInfo>(`${conv(id)}/documenti`, {
    method: 'POST',
    body: fileForm({ tipo: d.tipo, tipoLibero: d.tipoLibero || undefined, azione: d.azione }, d.file),
  });
export const replaceDocument = (id: string, numero: number, file: File) =>
  request<ConversationDocumentInfo>(docPath(id, numero), { method: 'PUT', body: fileForm({}, file) });
export const removeDocument = (id: string, numero: number) => request<void>(docPath(id, numero), { method: 'DELETE' });
export const undoDocument = (id: string, numero: number) => request<ConversationDocumentInfo>(`${docPath(id, numero)}/annulla`, { method: 'POST' });
export const approveDocument = (id: string, numero: number) => request<ConversationDocumentInfo>(`${docPath(id, numero)}/approva`, { method: 'POST' });
export const getRetention = () => request<RetentionSettings>('/assistant/impostazioni/conservazione');
export const saveRetention = (r: RetentionSettings) =>
  request<RetentionSettings>('/assistant/impostazioni/conservazione', { method: 'PUT', body: JSON.stringify(r) });

/** Scarica un file del backend col nome indicato da Content-Disposition. */
async function fetchFile(path: string): Promise<Response> {
  const session = loadSession(localStorage);
  const headers = new Headers();
  if (session) headers.set('Authorization', `Bearer ${session.token}`);
  const res = await fetch(`${apiBase(window.__ATTIPA_CONFIG__)}${path}`, { headers });
  if (!res.ok) throw new ApiError(res.status, await errorMessage(res));
  return res;
}

async function download(path: string, fallback: string): Promise<void> {
  const res = await fetchFile(path);
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallback;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** Configurazione dell'ente (fonti, incarichi, strutture, note, testi): file .json.gz da un'istanza all'altra. */
export const downloadConfigurazione = () => download('/fonti/configurazione', 'attipa-configurazione.json.gz');
export const importConfigurazione = (file: File, anteprima: boolean) =>
  request<ConfigurazioneRiepilogo>(`/fonti/configurazione${anteprima ? '?anteprima=true' : ''}`, { method: 'POST', body: fileForm({}, file) });
export const downloadDocument = (id: string, numero: number) => download(`${docPath(id, numero)}/rtf`, `documento-${numero}.rtf`);
export const downloadMessageRtf = (id: string, messageId: string) =>
  download(`${conv(id)}/messaggi/${encodeURIComponent(messageId)}/rtf`, 'risposta.rtf');
export const listTokens = () => request<ApiTokensResponse>('/tokens');
export const createToken = (name: string, days: number, contextProfile: ContextProfile | null = null) =>
  request<CreatedApiToken>('/tokens', { method: 'POST', body: JSON.stringify({ name, days, ...(contextProfile ? { contextProfile } : {}) }) });
/** Profilo di contesto di un token; null = quello dell'assistente. */
export const setTokenContext = (id: string, contextProfile: ContextProfile | null) =>
  request<ApiTokenInfo>(`/tokens/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ contextProfile }) });
export const getAssistantSettings = () => request<ContextProfile>('/assistant/impostazioni');
export const putAssistantSettings = (p: ContextProfile) => request<ContextProfile>('/assistant/impostazioni', { method: 'PUT', body: JSON.stringify(p) });
export const revokeToken = (id: string) => request<void>(`/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' });

// ------------------------------------------------------------ fonti dell'ente

const qs = (params: Record<string, string | undefined>): string => {
  const p = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1]));
  const s = p.toString();
  return s ? `?${s}` : '';
};
const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export const getEnte = () => request<EnteResponse>('/fonti/ente');
export const putEnte = (e: EnteSettings) => request<EnteSettings>('/fonti/ente', json('PUT', e));
export const addEnteFact = (f: { asOf: string; population: number | null; employees: number | null; source: string }) =>
  request<EntityFactInfo>('/fonti/ente/dati', json('POST', f));
export const deleteEnteFact = (id: string) => request<void>(`/fonti/ente/dati/${encodeURIComponent(id)}`, json('DELETE'));
export const getCatalogo = (data?: string) => request<CatalogoItem[]>(`/fonti/catalogo${qs({ data })}`);
export const getChecklist = (data?: string) => request<ChecklistResponse>(`/fonti/checklist${qs({ data })}`);

export type UnitBody = { code: string; name: string; validFrom: string; validTo: string | null };
export const listUnits = () => request<OrgUnitInfo[]>('/fonti/strutture');
export const createUnit = (u: UnitBody) => request<OrgUnitInfo>('/fonti/strutture', json('POST', u));
export const updateUnit = (id: string, u: UnitBody) => request<OrgUnitInfo>(`/fonti/strutture/${encodeURIComponent(id)}`, json('PUT', u));
export const deleteUnit = (id: string) => request<void>(`/fonti/strutture/${encodeURIComponent(id)}`, json('DELETE'));

export type ChapterNoteBody = Pick<NotaCapitolo, 'tipo' | 'capitolo' | 'articolo' | 'testo' | 'validFrom' | 'validTo'>;
export const listChapterNotes = () => request<NotaCapitolo[]>('/fonti/note-capitoli');
export const createChapterNote = (n: ChapterNoteBody) => request<NotaCapitolo>('/fonti/note-capitoli', json('POST', n));
export const updateChapterNote = (id: string, n: ChapterNoteBody) => request<NotaCapitolo>(`/fonti/note-capitoli/${encodeURIComponent(id)}`, json('PUT', n));
export const deleteChapterNote = (id: string) => request<void>(`/fonti/note-capitoli/${encodeURIComponent(id)}`, json('DELETE'));

export const listAppointments = (q: { data?: string; ruolo?: string } = {}) => request<Incarico[]>(`/fonti/incarichi${qs(q)}`);
export const createAppointment = (a: AppointmentDtoBody) => request<Incarico>('/fonti/incarichi', json('POST', a));
export const updateAppointment = (id: string, a: AppointmentDtoBody) => request<Incarico>(`/fonti/incarichi/${encodeURIComponent(id)}`, json('PUT', a));

export type SourceBody = { catalogKey: string } | { name: string; area: FonteArea; validity: FonteValidita; textRequired: boolean };
export const listSources = () => request<Fonte[]>('/fonti');
export const createSource = (s: SourceBody) => request<Fonte>('/fonti', json('POST', s));
export const patchSource = (id: string, p: { notApplicableReason?: string | null; atUrl?: string | null; documentId?: string | null }) =>
  request<Fonte>(`/fonti/${encodeURIComponent(id)}`, json('PATCH', p));
export const deleteSource = (id: string) => request<void>(`/fonti/${encodeURIComponent(id)}`, json('DELETE'));
export const listVersions = (sourceId: string) => request<FonteVersione[]>(`/fonti/${encodeURIComponent(sourceId)}/versioni`);
export const createVersion = (sourceId: string, v: VersionDto) => request<FonteVersione>(`/fonti/${encodeURIComponent(sourceId)}/versioni`, json('POST', v));
export const updateVersion = (id: string, v: VersionDto) => request<FonteVersione>(`/fonti/versioni/${encodeURIComponent(id)}`, json('PUT', v));
export const deleteVersion = (id: string) => request<void>(`/fonti/versioni/${encodeURIComponent(id)}`, json('DELETE'));

// ------------------------------------------------------------ norme

export const listNorme = (q: { kind?: DocumentKind; data?: string } = {}) => request<NormaSummary[]>(`/norme${qs(q)}`);
export const searchNorme = (q: { q: string; kind?: DocumentKind; data?: string; limit?: string; includi?: string }) =>
  request<NormaSearchResult>(`/norme/cerca${qs(q)}`);
export const getTesto = (versionId: string) => request<NormaTesto>(`/norme/versioni/${encodeURIComponent(versionId)}/testo`);
/**
 * File originale di una versione. PDF aperto nel visualizzatore del browser (scheda già aperta al clic, così il blocco
 * dei popup non interviene); gli altri formati scaricati con il loro nome.
 */
export async function apriOriginale(versionId: string, original: { name: string; type: string | null }): Promise<void> {
  const path = `/norme/versioni/${encodeURIComponent(versionId)}/originale`;
  if (original.type !== 'pdf') return download(path, original.name);
  const tab = window.open('', '_blank');
  try {
    const blob = await (await fetchFile(path)).blob();
    const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
    if (tab) tab.location.href = url;
    else window.location.assign(url);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}
export const getNorma = (id: string, data?: string) => request<NormaDetail>(`/norme/${encodeURIComponent(id)}${qs({ data })}`);
export const getDraft = (id: string) => request<NormaDraft>(`/norme/versioni/${encodeURIComponent(id)}`);
/** 201 con la legge scaricata, oppure 202 con la posizione in coda (download ancora in corso). */
export const addNormattiva = (ref: string, reference?: string) =>
  request<NormaDetail | NormaQueued>('/norme/normattiva', json('POST', { ref, ...(reference ? { reference } : {}) }));
export const getCatalogoLeggi = () => request<CatalogResponse>('/norme/catalogo');
export const retryCatalogoLeggi = () => request<{ rimessi: number }>('/norme/catalogo/riprova', { method: 'POST' });
export const syncNormattiva = () => request<NormaSyncStarted>('/norme/normattiva/aggiorna', { method: 'POST' });
export function uploadNorma(file: File, opts: { documentId?: string; kind?: 'regolamento' | 'piano' } = {}): Promise<NormaDraft> {
  const form = new FormData();
  form.append('file', file);
  if (opts.documentId) form.append('documentId', opts.documentId);
  else if (opts.kind) form.append('kind', opts.kind);
  return request<NormaDraft>('/norme/upload', { method: 'POST', body: form });
}
export const updateDraft = (id: string, p: DraftPatch) => request<NormaDraft>(`/norme/versioni/${encodeURIComponent(id)}`, json('PUT', p));
export const publishDraft = (id: string) => request<NormaPublishResult>(`/norme/versioni/${encodeURIComponent(id)}/pubblica`, { method: 'POST' });
export const deleteDraft = (id: string) => request<void>(`/norme/versioni/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const archiveNorma = (id: string) => request<void>(`/norme/${encodeURIComponent(id)}/archivia`, { method: 'POST' });

/** Messaggio per l'utente da un errore qualsiasi. */
export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export async function login(username: string, password: string): Promise<AuthResponse> {
  try {
    return await request<AuthResponse>('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
  } catch (e) {
    throw new Error(loginErrorMessage(e), { cause: e });
  }
}

/** Messaggio per l'utente in caso di login fallito. */
export function loginErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 401) return e.message.startsWith('Accesso non autorizzato') ? e.message : 'Credenziali non valide';
    if (e.status === 400) return 'Username non valido';
    if (e.status === 503) return e.message;
    return `Errore del server (${e.status})`;
  }
  return 'Server non raggiungibile';
}

/** Data ISO → gg/mm/aaaa hh:mm, «mai» se assente. */
export function formatDateTime(iso: string | null): string {
  if (!iso) return 'mai';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });
}
