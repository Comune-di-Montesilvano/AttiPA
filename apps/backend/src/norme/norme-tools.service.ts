import { HttpException, Injectable } from '@nestjs/common';
import { DEFAULT_CONTEXT_PROFILE, LAW_AREAS, type AssistantStep, type ContextProfile, type DocumentKind, type LawArea } from '@attipa/shared-types';
import type { ToolOutcome } from '../tools/tinn-tools.service.js';
import type { ChunkScope } from './chunks.js';
import { estremiKey, parseEstremi, titleWords, type ResolveQuery } from './estremi.js';
import { LawQueueService, type LawJobStatus } from './law-queue.service.js';
import type { NormattivaCandidate } from './normattiva.client.js';
import { parseToolDate } from './lookup.js';
import { LIST_PAGE, NormeService } from './norme.service.js';
import {
  INCLUDE,
  MAX_LAWS,
  NORME_ARTICOLO,
  NORME_CERCA,
  NORME_ELENCO,
  NORME_INDICE,
  NORMATTIVA_SCARICA,
  ESTREMI_MAX,
  SEARCH_KINDS,
  areasForModel,
  missingForModel,
  articleForModel,
  listForModel,
  outlineForModel,
  searchForModel,
} from './norme-tools.js';
import { todayRome } from './references.js';

function text(args: Record<string, unknown>, name: string, opts: { required: boolean; min?: number; max?: number }): string | undefined {
  const v = args[name];
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw new Error(`parametro mancante: ${name}`);
    return undefined;
  }
  if (typeof v !== 'string' && typeof v !== 'number') throw new Error(`parametro ${name}: testo atteso`);
  const s = String(v).trim();
  if (opts.min && s.length < opts.min) throw new Error(`parametro ${name}: almeno ${opts.min} caratteri`);
  if (opts.max && s.length > opts.max) throw new Error(`parametro ${name}: al massimo ${opts.max} caratteri`);
  return s;
}

function positive(args: Record<string, unknown>, name: string): number | undefined {
  const v = args[name];
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error(`parametro ${name}: numero intero da 1 in su`);
  return n;
}

function list(args: Record<string, unknown>, name: string, max: number): string[] | undefined {
  const v = args[name];
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== 'string' || !x.trim() || x.length > 300)) {
    throw new Error(`parametro ${name}: elenco di al massimo ${max} testi`);
  }
  return (v as string[]).map((x) => x.trim());
}

function kind(args: Record<string, unknown>): DocumentKind | undefined {
  const tipo = text(args, 'tipo', { required: false });
  if (tipo !== undefined && !(SEARCH_KINDS as readonly string[]).includes(tipo)) {
    throw new Error(`parametro tipo: «${tipo}» non valido (${SEARCH_KINDS.join(', ')})`);
  }
  return tipo as DocumentKind | undefined;
}

function date(args: Record<string, unknown>): string | undefined {
  const raw = text(args, 'data', { required: false });
  if (raw === undefined) return undefined;
  const d = parseToolDate(raw);
  if (!d) throw new Error(`parametro data: «${raw}» non è una data (GG/MM/AAAA o AAAA-MM-GG)`);
  return d;
}

/** Attesa complessiva di normattiva_scarica (risoluzione + download): oltre, la legge resta in coda. */
export const SCARICA_WAIT_MS = 60_000;
const CANDIDATES_SHOWN = 5;
const UNREACHABLE = 'Normattiva non raggiungibile: riprova più tardi.';
const candidateLine = (c: NormattivaCandidate): string => `${c.urn} | ${c.estremi} | ${c.titolo.length > 60 ? `${c.titolo.slice(0, 60).trimEnd()}…` : c.titolo}`;

function flag(args: Record<string, unknown>, name: string): boolean {
  const v = args[name];
  return v === true || v === 'true';
}

function area(args: Record<string, unknown>): LawArea | undefined {
  const a = text(args, 'area', { required: false, max: 40 });
  if (a !== undefined && !LAW_AREAS.some((x) => x.value === a)) {
    throw new Error(`parametro area: «${a}» non valida (${LAW_AREAS.map((x) => x.value).join(', ')})`);
  }
  return a as LawArea | undefined;
}

/** Strumenti norme per assistente e MCP: argomenti del modello → NormeService → JSON entro il profilo. */
@Injectable()
export class NormeToolsService {
  constructor(
    private readonly norme: NormeService,
    private readonly queue: LawQueueService,
  ) {}

  /** Esegue uno strumento; ogni errore diventa testo per il modello, mai un'eccezione. */
  async run(name: string, args: Record<string, unknown>, profile: ContextProfile = DEFAULT_CONTEXT_PROFILE): Promise<ToolOutcome> {
    const step: AssistantStep = { tool: name, params: args };
    try {
      if (name === NORME_CERCA) return await this.cerca(args, profile, step);
      if (name === NORME_ARTICOLO) {
        const documento = text(args, 'documento', { required: true, max: 300 })!;
        const articolo = text(args, 'articolo', { required: true, max: 40 })!;
        const allegato = text(args, 'allegato', { required: false, max: 32 });
        const comma = text(args, 'comma', { required: false, max: 20 });
        const parte = positive(args, 'parte');
        const data = date(args);
        step.params = {
          documento,
          articolo,
          ...(allegato ? { allegato } : {}),
          ...(comma ? { comma } : {}),
          ...(parte ? { parte } : {}),
          ...(data ? { data } : {}),
        };
        const a = await this.norme.article(documento, articolo, data, allegato);
        const out = articleForModel(a, profile, { ...(comma !== undefined ? { comma } : {}), ...(parte !== undefined ? { parte } : {}) });
        step.rows = 1;
        return { text: out, step };
      }
      if (name === NORME_INDICE) {
        const documento = text(args, 'documento', { required: true, max: 300 })!;
        const sezione = text(args, 'sezione', { required: false, max: 100 });
        step.params = { documento, ...(sezione ? { sezione } : {}) };
        const { doc, nodes } = await this.norme.outlineOf(documento);
        step.rows = 1;
        return { text: outlineForModel(doc, nodes, sezione, profile), step };
      }
      if (name === NORME_ELENCO) return await this.elenco(args, step);
      if (name === NORMATTIVA_SCARICA) return await this.scarica(args, step);
      throw new Error(`strumento inesistente: ${name}`);
    } catch (e) {
      step.error = e instanceof HttpException || e instanceof Error ? e.message : String(e);
      return { text: JSON.stringify({ error: step.error }), step };
    }
  }

  private async elenco(args: Record<string, unknown>, step: AssistantStep): Promise<ToolOutcome> {
    const testo = text(args, 'testo', { required: false, max: 100 });
    const tipo = kind(args);
    const materia = area(args);
    const anche = flag(args, 'anche_da_scaricare');
    const pagina = positive(args, 'pagina') ?? 1;
    step.params = {
      ...(testo ? { testo } : {}),
      ...(tipo ? { tipo } : {}),
      ...(materia ? { area: materia } : {}),
      ...(anche ? { anche_da_scaricare: true } : {}),
      pagina,
    };
    const needCatalog = anche || materia !== undefined || (!testo && !tipo);
    const [catalog, present] = needCatalog ? await Promise.all([this.norme.catalogForEnte(), this.norme.vigentiOverview()]) : [[], []];
    if (!testo && !tipo && !materia) {
      step.rows = present.length;
      return { text: areasForModel(present, catalog, anche), step };
    }
    const entries = materia ? catalog.filter((e) => e.aree.includes(materia)) : catalog;
    const { rows, total } = await this.norme.listDocuments({
      ...(testo ? { testo } : {}),
      ...(tipo ? { tipo } : {}),
      ...(materia ? { urns: entries.map((e) => e.urn) } : {}),
      pagina,
    });
    step.rows = rows.length;
    const out = listForModel(rows, total, pagina, LIST_PAGE);
    if (!anche || (tipo && tipo !== 'legge')) return { text: out, step };
    const have = new Set(present.map((d) => d.urn?.toLowerCase()).filter(Boolean));
    const words = testo?.toLowerCase();
    const missing = entries.filter(
      (e) => !have.has(e.urn.toLowerCase()) && (!words || e.titolo.toLowerCase().includes(words) || e.estremi.toLowerCase().includes(words)),
    );
    return { text: JSON.stringify({ ...(JSON.parse(out) as object), da_scaricare: missingForModel(missing.slice(0, LIST_PAGE)) }), step };
  }

  /** Estremi → lavoro `risolvi` → un solo candidato vigente → lavoro `scarica`, entro SCARICA_WAIT_MS. */
  private async scarica(args: Record<string, unknown>, step: AssistantStep): Promise<ToolOutcome> {
    const raw = text(args, 'estremi', { required: true, min: 2, max: ESTREMI_MAX })!;
    step.params = { estremi: raw };
    const deadline = Date.now() + SCARICA_WAIT_MS;
    const left = () => Math.max(0, deadline - Date.now());
    const query: ResolveQuery = parseEstremi(raw) ?? { titolo: titleWords(raw) };
    const answer = (body: Record<string, unknown>): ToolOutcome => {
      if (typeof body['error'] === 'string') step.error = body['error'];
      return { text: JSON.stringify(body), step };
    };
    const r = await this.queue.wait(
      await this.queue.enqueue({ azione: 'risolvi', chiave: estremiKey(query), richiesta: { ...query }, origine: 'assistente', richiestoDa: 'assistente' }),
      left(),
    );
    if (r.stato !== 'fatto') return answer(this.notDone(r));
    // Tutti i candidati per decidere; solo i primi CANDIDATES_SHOWN nelle risposte.
    const candidati = (r.esito?.['candidati'] ?? []) as NormattivaCandidate[];
    if (!candidati.length) return answer({ esito: 'Nessun atto trovato su Normattiva con questi estremi.' });
    if ('titolo' in query) {
      return answer({
        esito: 'Nessun atto scaricato: candidati per parole del titolo.',
        candidati: candidati.slice(0, CANDIDATES_SHOWN).map(candidateLine),
        nota: 'Richiamare normattiva_scarica con l\'URN del candidato giusto.',
      });
    }
    const vigenti = candidati.filter((c) => c.vigente);
    if (!vigenti.length) return answer({ esito: 'Abrogato: non scaricabile.' });
    if (vigenti.length > 1) {
      return answer({ esito: 'Più atti con questi estremi: richiamare con l\'URN di quello giusto.', candidati: vigenti.slice(0, CANDIDATES_SHOWN).map(candidateLine) });
    }
    const c = vigenti[0]!;
    const present = await this.norme.lawByUrn(c.urn);
    if (present && !present.archived) return answer({ esito: `Già presente: ${present.reference || c.estremi} — ${present.title}`, id: present.id });
    const s = await this.queue.wait(
      await this.queue.enqueue({ azione: 'scarica', chiave: c.urn, richiesta: { ref: c.urn }, origine: 'assistente', richiestoDa: 'assistente' }),
      left(),
    );
    if (s.stato !== 'fatto') return answer(this.notDone(s));
    step.rows = 1;
    return answer({
      esito: `Scaricata: ${c.estremi} — ${c.titolo}`,
      id: s.esito?.['documentId'] ?? null,
      nota: 'Articoli e ricerca per parole disponibili ora, per significato quando gli embedding sono pronti.',
    });
  }

  private notDone(s: LawJobStatus): Record<string, unknown> {
    if (s.stato === 'errore') {
      const status = Number(s.esito?.['status']);
      return { error: !status || status >= 500 ? UNREACHABLE : (s.errore ?? UNREACHABLE) };
    }
    return { esito: s.posizione ? `In coda, posizione ${s.posizione}: riprova tra qualche minuto.` : 'In corso: riprova tra qualche minuto.' };
  }

  private async cerca(args: Record<string, unknown>, profile: ContextProfile, step: AssistantStep): Promise<ToolOutcome> {
    const domanda = text(args, 'domanda', { required: true, min: 2, max: 500 })!;
    const data = date(args);
    const tipo = kind(args);
    const leggi = list(args, 'leggi', MAX_LAWS);
    const includi = list(args, 'includi', INCLUDE.length);
    if (includi?.some((x) => !(INCLUDE as readonly string[]).includes(x))) {
      throw new Error(`parametro includi: valori ammessi ${INCLUDE.join(', ')}`);
    }
    step.params = { domanda, ...(data ? { data } : {}), ...(tipo ? { tipo } : {}), ...(leggi ? { leggi } : {}), ...(includi ? { includi } : {}) };
    const documents = leggi ? await Promise.all(leggi.map(async (l) => (await this.norme.resolveDocument(l, data ?? todayRome())).id)) : undefined;
    const scopes: ChunkScope[] = ['corpo', ...(includi ?? []).map((x) => (x === 'allegati' ? 'allegato' : 'transitorie') as ChunkScope)];
    const base = { ...(tipo ? { kind: tipo } : {}), scopes, ...(documents ? { documents } : {}) };
    const res = await this.norme.search(domanda, {
      ...(data ? { date: data } : {}),
      ...base,
      limit: profile.results,
      // Una sola legge indicata: il tetto per documento toglierebbe proprio i passaggi chiesti.
      perDocument: documents?.length === 1 ? profile.results : profile.perDocument,
      meaningOnly: profile.meaningOnly,
    });
    step.rows = res.hits.length;
    // Data anteriore ai testi caricati: dirlo, invece di un elenco vuoto che sembra «nessuna norma».
    let note: string | undefined;
    if (res.hits.length === 0 && data) {
      const {
        hits: [later],
      } = await this.norme.search(domanda, { ...base, limit: 1 });
      if (later) {
        note = `Nessun testo vigente al ${data}. Ci sono risultati in versioni successive (es. «${later.title}» vigente dal ${later.validFrom}): versioni precedenti non caricate.`;
      }
    }
    return { text: searchForModel(res, domanda, profile, note, documents !== undefined), step };
  }
}
