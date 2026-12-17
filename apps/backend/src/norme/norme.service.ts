import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull, QueryFailedError, type EntityManager } from 'typeorm';
import type {
  DocumentKind,
  NormaArticle,
  JwtOperatorPayload,
  NormaDetail,
  NormaDraft,
  NormaPublishResult,
  NormaSearchHit,
  NormaSearchResult,
  NormaSummary,
  NormaSyncResult,
  NormaTesto,
  NormaVersionInfo,
  NormaQueued,
  EnteTipo,
  LawCatalogEntry,
  CatalogLaw,
  CatalogResponse,
  NormaSyncStarted,
} from '@attipa/shared-types';
import type { AppConfiguration } from '../config/configuration.js';
import { Document } from '../entities/document.entity.js';
import { DocumentChunk } from '../entities/document-chunk.entity.js';
import { DocumentVersion } from '../entities/document-version.entity.js';
import { LlmService } from '../llm/llm.service.js';
import { CHUNKER_VERSION, chunkMarkdown, type ChunkScope } from './chunks.js';
import { DocgenClient, extensionOf } from './docgen.client.js';
import { NormattivaClient, type NormattivaText, type NormattivaUpdated } from './normattiva.client.js';
import { lawTitle, referenceFromUrn, todayRome, vigenzaDate } from './references.js';
import { matchDocuments, normalizeArticle } from './lookup.js';
import { CANDIDATES, FTS_EXPR, ORIGIN_WEIGHT, anyWordsQuery, reweigh, rrf } from './search.js';
import { LAW_CATALOG, catalogByUrn, catalogFor } from './law-catalog.js';
import { LawQueueService, type LawJobStatus } from './law-queue.service.js';
import type { LawJobOrigin } from '../entities/law-import.entity.js';
import { ENTE_KEY } from '../fonti/fonti.service.js';
import { outline, type OutlineNode } from './outline.js';
import { stripVig } from './estremi.js';

/** File caricato (multer, in memoria). */
export interface UploadedDoc {
  originalname: string;
  buffer: Buffer;
}

/** Chunk inseriti per statement (limite di parametri di Postgres). */
const INSERT_BATCH = 500;
/** Scope che la ricerca può escludere (e contare); `abrogato` è sempre fuori. */
const EXCLUDABLE = ['allegato', 'transitorie'] as const;
/** Documenti elencati in «trovato anche in». */
const ALSO_IN = 5;
/** Cursore dell'aggiornamento giornaliero in app_settings: `{ ultimoControllo: 'AAAA-MM-GG' }`. */
export const UPDATE_CURSOR_KEY = 'norme.aggiornamento';
/** Oltre (≈ 12 mesi, limite dell'elenco degli aggiornati) si riscaricano tutte le leggi. */
const AGGIORNAMENTO_MAX_GIORNI = 360;
const AGGIORNAMENTO_SOVRAPPOSIZIONE = 2;
/** Attesa di un lavoro dell'aggiornamento: la coda può avere davanti un catalogo intero. */
const SYNC_WAIT_MS = 6 * 3600 * 1000;
const DAY_MS = 86_400_000;
const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY_MS);
/** Attesa massima dell'admin che aggiunge una legge: il download in corso (≤ 150 s) più il suo. */
const ADMIN_WAIT_MS = 170_000;
const PERMALINK_RE = /^https:\/\/(?:www\.)?normattiva\.it\/uri-res\/N2Ls\?/i;
const LAW_URN_RE = /^urn:nir:[a-z.]+:[a-z.]+:\d{4}-\d{2}-\d{2};\d+[a-z]*$/;

/** URN normalizzato di un riferimento (URN o permalink, senza `!vig=`); null se non è un URN semplice. */
export function lawKey(ref: string): string | null {
  const urn = stripVig(ref.trim().replace(PERMALINK_RE, '')).toLowerCase();
  return LAW_URN_RE.test(urn) ? urn : null;
}

/** Errore di un lavoro della coda con il codice HTTP originale (409, 404…). */
function jobError(s: LawJobStatus): HttpException {
  const msg = s.errore ?? 'Download non riuscito';
  switch (s.esito?.['status']) {
    case 400:
      return new BadRequestException(msg);
    case 404:
      return new NotFoundException(msg);
    case 409:
      return new ConflictException(msg);
    case 422:
      return new UnprocessableEntityException(msg);
    default:
      return new ServiceUnavailableException(msg);
  }
}
/** Righe per pagina dell'elenco dei documenti per il modello. */
export const LIST_PAGE = 25;

/**
 * Domanda che nomina un allegato preciso («allegato II.14», «Allegato XV», «allegato A», «allegato 4/2»).
 * «documenti allegati all'offerta» o «allegato a pena di…» sono il senso comune: non aprono gli allegati.
 */
const ANNEX_NAMED_RE = /\b[Aa]llegat[oi]\s+(?:[IVX]+(?:[.\s]?\d+)?\b|[ivx]+[.\s]\d|[A-Z](?![\w'’])|\d)/;

/** Perimetro della ricerca: richiesto, o corpo più quanto nominato nella domanda; mai `abrogato`. */
export function searchScopes(q: string, requested?: ChunkScope[]): ChunkScope[] {
  const out = new Set<ChunkScope>(requested?.length ? requested : ['corpo']);
  if (ANNEX_NAMED_RE.test(q)) out.add('allegato');
  if (/transitori|abrogazion/i.test(q)) out.add('transitorie');
  out.delete('abrogato');
  return [...out];
}
/** app_settings: versione del chunker con cui sono stati fatti i passaggi. */
const CHUNKER_KEY = 'norme.chunker';
/** Testi per chiamata di embedding (anche LlmService.embed lavora a lotti di 32). */
const EMBED_BATCH = 32;

const isAdmin = (user: JwtOperatorPayload): boolean => user.role === 'admin';
const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex');
const isUniqueViolation = (e: unknown): boolean =>
  e instanceof QueryFailedError && (e.driverError as { code?: string } | undefined)?.code === '23505';
const articlesOf = (md: string): string[] => [...md.matchAll(/^####\s+Art\.\s+(\S+)/gm)].map((m) => m[1]!);
const titleOf = (md: string): string | undefined => /^#\s+(.+?)\s*$/m.exec(md)?.[1];

/** Versioni vigenti alla data $1: la più recente pubblicata per documento non archiviato. */
const VIGENTI = `
  SELECT DISTINCT ON (v.document_id) v.id, v.document_id, v.valid_from::text AS valid_from
  FROM document_versions v JOIN documents d ON d.id = v.document_id
  WHERE v.status = 'published' AND v.valid_from <= $1::date AND d.archived_at IS NULL AND d.abrogata_dal IS NULL
  ORDER BY v.document_id, v.valid_from DESC`;

interface SummaryRow {
  id: string;
  kind: DocumentKind;
  title: string;
  reference: string;
  source: 'normattiva' | 'upload';
  version_id: string | null;
  valid_from: string | null;
  has_draft?: boolean;
  next_from?: string | null;
}

const toSummary = (r: SummaryRow): NormaSummary => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  reference: r.reference,
  source: r.source,
  versionId: r.version_id,
  validFrom: r.valid_from,
  draft: r.has_draft ?? r.version_id === null,
  nextFrom: r.next_from ?? null,
});

@Injectable()
export class NormeService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('NormeService');
  /** Embedding in coda, uno alla volta: una pubblicazione non aspetta il modello. */
  private queue: Promise<void> = Promise.resolve();
  private stopping = false;
  private readonly queryEmbedTimeoutMs: number;

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly docgen: DocgenClient,
    private readonly normattiva: NormattivaClient,
    private readonly llm: LlmService,
    config: ConfigService<AppConfiguration, true>,
    private readonly lawQueue: LawQueueService,
  ) {
    this.queryEmbedTimeoutMs = config.get('norme', { infer: true }).queryEmbedTimeoutMs;
  }

  onModuleInit(): void {
    this.lawQueue.register('aggiornati', async (job) => {
      const r = job.richiesta ?? {};
      return { atti: (await this.normattiva.updated(String(r['dal']), String(r['al']))).atti };
    });
    this.lawQueue.register('risolvi', async (job) => ({ candidati: (await this.normattiva.resolve(job.richiesta ?? {})).candidati }));
    this.lawQueue.register('stato', (job) => this.checkRepeal(String(job.richiesta?.['urn'] ?? job.chiave)));
    this.lawQueue.register('scarica', async (job) => {
      const r = job.richiesta ?? {};
      const reference = typeof r['reference'] === 'string' ? r['reference'] : undefined;
      return { ...(await this.importLaw(String(r['ref'] ?? job.chiave), job.origine, job.richiestoDa ?? 'normattiva', reference)) };
    });
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    await this.queue;
  }

  /** Coda degli embedding vuota (test e comandi admin). */
  idle(): Promise<void> {
    return this.queue;
  }

  // ---------------------------------------------------------------- lettura

  async list(user: JwtOperatorPayload, opts: { kind?: DocumentKind; date?: string }): Promise<NormaSummary[]> {
    const rows = (await this.ds.query(
      `WITH vig AS (${VIGENTI}),
       info AS (
         SELECT d.id,
           $3::boolean AND EXISTS (SELECT 1 FROM document_versions x WHERE x.document_id = d.id AND x.status = 'draft') AS has_draft,
           (SELECT min(f.valid_from)::text FROM document_versions f
             WHERE f.document_id = d.id AND f.status = 'published' AND f.valid_from > $1::date) AS next_from
         FROM documents d WHERE d.archived_at IS NULL AND d.abrogata_dal IS NULL)
       SELECT d.id, d.kind, d.title, d.reference, d.source, vig.id AS version_id, vig.valid_from, info.has_draft,
         CASE WHEN vig.id IS NULL THEN info.next_from END AS next_from
       FROM documents d JOIN info ON info.id = d.id LEFT JOIN vig ON vig.document_id = d.id
       WHERE ($2::varchar IS NULL OR d.kind = $2)
         AND (vig.id IS NOT NULL OR info.has_draft OR info.next_from IS NOT NULL)
       ORDER BY d.kind, d.title`,
      [opts.date ?? todayRome(), opts.kind ?? null, isAdmin(user)],
    )) as SummaryRow[];
    return rows.map(toSummary);
  }

  async detail(user: JwtOperatorPayload, id: string, date?: string): Promise<NormaDetail> {
    const [row] = (await this.ds.query(
      `WITH vig AS (${VIGENTI})
       SELECT d.id, d.kind, d.title, d.reference, d.source, vig.id AS version_id, vig.valid_from
       FROM documents d LEFT JOIN vig ON vig.document_id = d.id
       WHERE d.id = $2 AND d.archived_at IS NULL`,
      [date ?? todayRome(), id],
    )) as SummaryRow[];
    if (!row || (!row.version_id && !isAdmin(user))) throw new NotFoundException('Nessuna versione vigente alla data');
    const versions = (await this.ds.query(
      `SELECT id, status, valid_from::text AS valid_from, created_at, published_at FROM document_versions
       WHERE document_id = $1 AND (status = 'published' OR $2::boolean)
       ORDER BY (status = 'draft') DESC, valid_from DESC NULLS FIRST, created_at DESC`,
      [id, isAdmin(user)],
    )) as { id: string; status: 'draft' | 'published'; valid_from: string | null; created_at: Date; published_at: Date | null }[];
    let markdown = '';
    let chunks = 0;
    let embedded = 0;
    if (row.version_id) {
      const [v] = (await this.ds.query(
        `SELECT v.markdown,
           (SELECT count(*)::int FROM document_chunks c WHERE c.version_id = v.id) AS chunks,
           (SELECT count(*)::int FROM document_chunks c WHERE c.version_id = v.id
              AND c.embedding IS NOT NULL AND c.embedding_model = $2) AS embedded
         FROM document_versions v WHERE v.id = $1`,
        [row.version_id, this.llm.embedModel],
      )) as { markdown: string; chunks: number; embedded: number }[];
      ({ markdown, chunks, embedded } = v!);
    }
    return {
      ...toSummary(row),
      markdown,
      chunks,
      embedded,
      versions: versions.map(
        (v): NormaVersionInfo => ({
          id: v.id,
          status: v.status,
          validFrom: v.valid_from,
          createdAt: new Date(v.created_at).toISOString(),
          publishedAt: v.published_at ? new Date(v.published_at).toISOString() : null,
        }),
      ),
    };
  }

  /** Versione leggibile dall'utente: bozze e documenti archiviati solo per gli admin. */
  private async readable(user: JwtOperatorPayload, id: string): Promise<DocumentVersion & { document: Document }> {
    const v = await this.ds.getRepository(DocumentVersion).findOne({ where: { id }, relations: { document: true } });
    if (!v?.document || (!isAdmin(user) && (v.status !== 'published' || v.document.archivedAt))) throw new NotFoundException('Versione non trovata');
    return v as DocumentVersion & { document: Document };
  }

  async testo(user: JwtOperatorPayload, id: string): Promise<NormaTesto> {
    const v = await this.readable(user, id);
    return {
      id: v.id,
      documentId: v.documentId,
      kind: v.document.kind,
      status: v.status,
      validFrom: v.validFrom,
      title: v.document.title,
      reference: v.document.reference,
      markdown: v.markdown,
      // `original` non è selezionato di default: nome e file si salvano insieme all'upload.
      original: v.originalName ? { name: v.originalName, type: v.originalType } : null,
    };
  }

  async originale(user: JwtOperatorPayload, id: string): Promise<{ data: Buffer; name: string; type: string | null }> {
    const v = await this.readable(user, id);
    const [row] = (await this.ds.query('SELECT original FROM document_versions WHERE id = $1', [id])) as { original: Buffer | null }[];
    if (!row?.original || !v.originalName) throw new NotFoundException('Nessun file originale per questa versione');
    return { data: row.original, name: v.originalName, type: v.originalType };
  }

  async version(id: string): Promise<NormaDraft> {
    const v = await this.ds.getRepository(DocumentVersion).findOne({ where: { id }, relations: { document: true } });
    if (!v || !v.document) throw new NotFoundException('Versione non trovata');
    const [fonte] = (await this.ds.query(
      `SELECT s.id AS "sourceId", s.name, sv.organ, sv.number, to_char(sv.act_date, 'YYYY-MM-DD') AS "actDate"
       FROM source_versions sv JOIN sources s ON s.id = sv.source_id WHERE sv.document_version_id = $1`,
      [id],
    )) as NonNullable<NormaDraft['fonte']>[];
    return {
      id: v.id,
      documentId: v.documentId,
      kind: v.document.kind,
      status: v.status,
      validFrom: v.validFrom,
      title: v.document.title,
      reference: v.document.reference,
      markdown: v.markdown,
      warnings: v.warnings,
      articles: articlesOf(v.markdown),
      fonte: fonte ?? null,
    };
  }

  // ---------------------------------------------------------------- ricerca

  /**
   * Ricerca ibrida nei testi vigenti alla data: full-text italiano e coseno sugli embedding del
   * modello attuale (ricerca esatta), fusi con RRF. Senza modello o con l'endpoint giù: solo
   * full-text. Perimetro: solo il corpo, salvo `scopes` o domanda che nomina allegati o norme
   * transitorie; i passaggi abrogati mai. Poi massimo `perDocument` passaggi per documento e
   * `meaningOnly` passaggi trovati solo per significato.
   */
  async search(
    q: string,
    opts: {
      date?: string;
      kind?: DocumentKind;
      limit?: number;
      scopes?: ChunkScope[];
      documents?: string[];
      perDocument?: number;
      meaningOnly?: number;
    },
  ): Promise<NormaSearchResult> {
    const date = opts.date ?? todayRome();
    const kind = opts.kind ?? null;
    const limit = opts.limit ?? 8;
    const scopes = searchScopes(q, opts.scopes);
    const documents = opts.documents?.length ? opts.documents : null;
    const scope = (n: number) => `WITH vig AS (${VIGENTI})
      SELECT c.id, c.scope FROM document_chunks c
      JOIN vig ON vig.id = c.version_id JOIN documents d ON d.id = vig.document_id
      WHERE ($2::varchar IS NULL OR d.kind = $2) AND c.scope = ANY($${n}::varchar[])
        AND ($${n + 1}::uuid[] IS NULL OR d.id = ANY($${n + 1}::uuid[]))`;
    const fts = (await this.ds.query(
      `${scope(4)} AND ${FTS_EXPR} @@ websearch_to_tsquery('italian', $3)
       ORDER BY ts_rank(${FTS_EXPR}, websearch_to_tsquery('italian', $3)) DESC, c.id LIMIT ${CANDIDATES}`,
      [date, kind, q, scopes, documents],
    )) as { id: string }[];
    // Nessun passaggio con tutte le parole (domande lunghe): quelli con una parte, i più ricchi prima.
    const partial = fts.length
      ? []
      : ((await this.ds.query(
          `${scope(4)} AND ${FTS_EXPR} @@ ${anyWordsQuery('$3')}
           ORDER BY ts_rank(${FTS_EXPR}, ${anyWordsQuery('$3')}) DESC, c.id LIMIT ${CANDIDATES}`,
          [date, kind, q, scopes, documents],
        )) as { id: string }[]);
    let semantic: { id: string }[] = [];
    if (this.llm.embedModel) {
      try {
        // Timeout breve: un endpoint lento o occupato dalla coda non blocca la ricerca.
        const [vector] = await this.llm.embed([q], this.queryEmbedTimeoutMs);
        semantic = (await this.ds.query(
          `${scope(5)} AND c.embedding IS NOT NULL AND c.embedding_model = $4
           ORDER BY c.embedding <=> $3::vector, c.id LIMIT ${CANDIDATES}`,
          [date, kind, `[${vector!.join(',')}]`, this.llm.embedModel, scopes, documents],
        )) as { id: string }[];
      } catch (e) {
        this.log.warn(`Ricerca solo full-text: embedding della domanda non riuscito (${e instanceof Error ? e.message : String(e)})`);
      }
    }
    const left = EXCLUDABLE.filter((s) => !scopes.includes(s));
    const excluded = { allegato: 0, transitorie: 0 };
    if (left.length) {
      const counts = (await this.ds.query(
        `SELECT s.scope, count(*)::int AS n FROM (${scope(4)} AND ${FTS_EXPR} @@ websearch_to_tsquery('italian', $3)) s GROUP BY s.scope`,
        [date, kind, q, left, documents],
      )) as { scope: 'allegato' | 'transitorie'; n: number }[];
      for (const c of counts) excluded[c.scope] = c.n;
    }
    const byText = new Set(fts.map((r) => r.id));
    const bySomeWords = new Set(partial.map((r) => r.id));
    const byMeaning = new Set(semantic.map((r) => r.id));
    const ranked = rrf([(fts.length ? fts : partial).map((r) => r.id), semantic.map((r) => r.id)]);
    if (ranked.length === 0) return { hits: [], excluded, alsoIn: [] };
    const rows = (await this.ds.query(
      `SELECT c.id, c.heading, c.article, c.text, c.scope, c.annex, c.version_id, v.valid_from::text AS valid_from,
         d.id AS document_id, d.title, d.reference, d.kind, d.source, d.origine
       FROM document_chunks c JOIN document_versions v ON v.id = c.version_id JOIN documents d ON d.id = v.document_id
       WHERE c.id = ANY($1::uuid[])`,
      [ranked.map((r) => r.id)],
    )) as {
      id: string;
      heading: string;
      article: string | null;
      text: string;
      scope: ChunkScope;
      annex: string | null;
      version_id: string;
      valid_from: string;
      document_id: string;
      title: string;
      reference: string;
      kind: DocumentKind;
      source: 'normattiva' | 'upload';
      origine: string | null;
    }[];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const ordered = reweigh(ranked, (id) => (byId.get(id)?.origine === 'assistente' ? ORIGIN_WEIGHT.assistente : 1));
    const perDocument = opts.perDocument ?? Infinity;
    const meaningOnly = opts.meaningOnly ?? Infinity;
    const shown = new Map<string, number>();
    const overflow = new Map<string, number>();
    let meaningShown = 0;
    const hits: NormaSearchHit[] = [];
    for (const { id, score } of ordered) {
      const r = byId.get(id);
      if (!r) continue;
      const allWords = byText.has(id);
      const someWords = bySomeWords.has(id);
      const words = allWords || someWords;
      if (!words && meaningShown >= meaningOnly) continue;
      if (hits.length >= limit || (shown.get(r.document_id) ?? 0) >= perDocument) {
        // Solo i passaggi con le parole cercate contano come «trovato anche in».
        if (words) overflow.set(r.document_id, (overflow.get(r.document_id) ?? 0) + 1);
        continue;
      }
      shown.set(r.document_id, (shown.get(r.document_id) ?? 0) + 1);
      if (!words) meaningShown++;
      hits.push({
        documentId: r.document_id,
        title: r.title,
        reference: r.reference,
        kind: r.kind,
        source: r.source,
        versionId: r.version_id,
        validFrom: r.valid_from,
        heading: r.heading,
        article: r.article,
        text: r.text,
        score,
        matchedBy: [
          ...(allWords ? ['parole' as const] : someWords ? ['alcune parole' as const] : []),
          ...(byMeaning.has(id) ? ['significato' as const] : []),
        ],
        scope: r.scope,
        annex: r.annex,
      });
    }
    const docs = new Map(rows.map((r) => [r.document_id, r]));
    const alsoIn = [...overflow.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, ALSO_IN)
      .map(([documentId, count]) => ({ documentId, title: docs.get(documentId)!.title, reference: docs.get(documentId)!.reference, count }));
    return { hits, excluded, alsoIn };
  }

  /**
   * Documento vigente alla data da id, estremi o parole del titolo («d.lgs. 36/2023», «regolamento
   * incentivi»); più documenti a pari merito → errore con l'elenco.
   */
  async resolveDocument(documento: string, day: string): Promise<SummaryRow & { version_id: string; valid_from: string }> {
    const docs = (await this.ds.query(
      `WITH vig AS (${VIGENTI})
       SELECT d.id, d.title, d.reference, d.kind, d.source, vig.id AS version_id, vig.valid_from
       FROM documents d JOIN vig ON vig.document_id = d.id`,
      [day],
    )) as (SummaryRow & { version_id: string; valid_from: string })[];
    const q = documento.trim();
    // Nome con id: il modello può risolvere un'ambiguità passando l'id.
    const label = (d: SummaryRow) => `${d.title}${d.reference ? ` (${d.reference})` : ''} (id ${d.id})`;
    const byId = docs.find((d) => d.id === q);
    if (byId) return byId;
    const matches = matchDocuments(q, docs);
    // Il documento che corrisponde meglio non è vigente alla data: dirlo, non ripiegare su un altro.
    await this.notInForceAt(q, day, matches[0]?.score ?? 0);
    if (matches.length === 0) {
      const all = [...docs].sort((a, b) => a.title.localeCompare(b.title, 'it'));
      const list = all.slice(0, 20).map(label).join('; ') + (all.length > 20 ? `; e altri ${all.length - 20}` : '');
      throw new NotFoundException(`Nessun documento vigente al ${day} corrisponde a «${q}». Documenti vigenti: ${list || 'nessuno'}.`);
    }
    const top = matches.filter((m) => m.score === matches[0]!.score);
    if (top.length > 1) {
      const names = top.slice(0, 5).map((m) => label(docs.find((x) => x.id === m.id)!));
      const more = top.length > 5 ? `; e altri ${top.length - 5}` : '';
      throw new NotFoundException(`«${q}» corrisponde a più documenti: ${names.join('; ')}${more}. Indicare gli estremi o l'id.`);
    }
    return docs.find((d) => d.id === top[0]!.id)!;
  }

  /**
   * Testo completo di un articolo vigente alla data, del corpo o dell'allegato indicato (`annex`).
   * Articolo assente nel corpo ma presente in allegati → errore che li elenca.
   */
  async article(documento: string, articolo: string, date?: string, annex?: string | null): Promise<NormaArticle> {
    const art = normalizeArticle(articolo);
    if (!art) throw new BadRequestException(`Articolo non valido: «${articolo}» (es. «12», «12-bis»)`);
    const day = date ?? todayRome();
    const doc = await this.resolveDocument(documento, day);
    const label = annex?.trim() ? await this.annexLabel(doc.version_id, doc.title, annex) : null;
    const rows = (await this.ds.query(
      `SELECT ordinal, heading, text FROM document_chunks
       WHERE version_id = $1 AND article = $2 AND annex IS NOT DISTINCT FROM $3 ORDER BY ordinal`,
      [doc.version_id, art, label],
    )) as { ordinal: number; heading: string; text: string }[];
    if (rows.length === 0) {
      if (label) throw new NotFoundException(`Art. ${art} non presente nell'allegato ${label} di «${doc.title}» (versione vigente dal ${doc.valid_from})`);
      const annexes = (await this.ds.query(
        `SELECT DISTINCT annex FROM document_chunks WHERE version_id = $1 AND article = $2 AND annex IS NOT NULL ORDER BY annex`,
        [doc.version_id, art],
      )) as { annex: string }[];
      if (annexes.length) {
        throw new NotFoundException(
          `Art. ${art} non presente nel corpo di «${doc.title}»: c'è negli allegati ${annexes.map((a) => a.annex || '(senza numero)').join(', ')}. Indicare l'allegato.`,
        );
      }
      throw new NotFoundException(`Art. ${art} non presente in «${doc.title}» (versione vigente dal ${doc.valid_from})`);
    }
    // Passaggi consecutivi = stesso articolo spezzato; un salto = altro articolo con lo stesso numero
    // (numerazione che riparte in una parte): si restituisce il primo.
    const runs: (typeof rows)[] = [];
    for (const r of rows) {
      const last = runs.at(-1);
      if (last && r.ordinal === last.at(-1)!.ordinal + 1) last.push(r);
      else runs.push([r]);
    }
    const chunks = runs[0]!;
    const others = runs.slice(1).map((run) => run[0]!.heading);
    return {
      documentId: doc.id,
      title: doc.title,
      reference: doc.reference,
      kind: doc.kind,
      source: doc.source,
      validFrom: doc.valid_from,
      article: art,
      annex: label,
      heading: chunks[0]!.heading,
      text: chunks.map((c) => c.text).join('\n\n'),
      ...(others.length ? { note: `Nel documento ci sono altri articoli ${art}: ${others.join('; ')}. Mostrato il primo.` } : {}),
    };
  }

  /**
   * Etichetta di allegato come salvata, da quella scritta dal modello («Allegato ii.14», «all. II. 14» → «II.14»).
   * Allegato inesistente → errore con quelli disponibili.
   */
  private async annexLabel(versionId: string, title: string, asked: string): Promise<string> {
    const key = (x: string) => x.replace(/^\s*all(?:egato|\.)?\s*/i, '').replace(/\s+/g, '').toUpperCase();
    const annexes = (
      (await this.ds.query(`SELECT DISTINCT annex FROM document_chunks WHERE version_id = $1 AND annex IS NOT NULL ORDER BY annex`, [versionId])) as {
        annex: string;
      }[]
    ).map((r) => r.annex);
    const found = annexes.find((a) => key(a) === key(asked));
    if (found !== undefined) return found;
    const shown = annexes.slice(0, 60).map((a) => a || '(senza numero)');
    throw new NotFoundException(
      `Allegato ${asked.trim()} non presente in «${title}»${annexes.length ? `; disponibili: ${shown.join(', ')}${annexes.length > shown.length ? '…' : ''}` : ': il documento non ha allegati'}.`,
    );
  }

  /** Struttura (parti, sezioni, articoli, allegati) della versione vigente di un documento. */
  async outlineOf(documento: string, date?: string): Promise<{ doc: SummaryRow; nodes: OutlineNode[] }> {
    const doc = await this.resolveDocument(documento, date ?? todayRome());
    const [v] = (await this.ds.query(`SELECT markdown FROM document_versions WHERE id = $1`, [doc.version_id])) as { markdown: string }[];
    return { doc, nodes: outline(v!.markdown) };
  }

  /** Documenti vigenti oggi, LIST_PAGE per pagina, per tipo e titolo; `testo` su titolo ed estremi. */
  async listDocuments(opts: { testo?: string; tipo?: DocumentKind; pagina: number; urns?: string[] }): Promise<{
    rows: { id: string; reference: string; title: string; kind: DocumentKind }[];
    total: number;
  }> {
    const like = opts.testo?.trim() ? `%${opts.testo.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const where = `FROM documents d JOIN vig ON vig.document_id = d.id
       WHERE ($2::varchar IS NULL OR d.kind = $2) AND ($3::text IS NULL OR d.title ILIKE $3 OR d.reference ILIKE $3)
         AND ($4::text[] IS NULL OR lower(d.normattiva_urn) = ANY($4))`;
    const params = [todayRome(), opts.tipo ?? null, like, opts.urns ? opts.urns.map((u) => u.toLowerCase()) : null];
    const [{ n }] = (await this.ds.query(`WITH vig AS (${VIGENTI}) SELECT count(*)::int AS n ${where}`, params)) as { n: number }[];
    const rows = (await this.ds.query(
      `WITH vig AS (${VIGENTI}) SELECT d.id, d.reference, d.title, d.kind ${where}
       ORDER BY d.kind, d.title, d.id LIMIT ${LIST_PAGE} OFFSET $5`,
      [...params, (Math.max(1, opts.pagina) - 1) * LIST_PAGE],
    )) as { id: string; reference: string; title: string; kind: DocumentKind }[];
    return { rows, total: n };
  }

  /** Documento Normattiva con questo URN (anche archiviato), null se assente. */
  async lawByUrn(urn: string): Promise<{ id: string; reference: string; title: string; archived: boolean } | null> {
    const [row] = (await this.ds.query(
      `SELECT id, reference, title, archived_at IS NOT NULL AS archived FROM documents WHERE lower(normattiva_urn) = lower($1) LIMIT 1`,
      [urn],
    )) as { id: string; reference: string; title: string; archived: boolean }[];
    return row ?? null;
  }

  /** Documenti vigenti oggi: tipo e URN (per i conteggi del catalogo in norme_elenco). */
  async vigentiOverview(): Promise<{ kind: DocumentKind; urn: string | null }[]> {
    return (await this.ds.query(`WITH vig AS (${VIGENTI}) SELECT d.kind, d.normattiva_urn AS urn FROM documents d JOIN vig ON vig.document_id = d.id`, [
      todayRome(),
    ])) as { kind: DocumentKind; urn: string | null }[];
  }

  /**
   * Se tra tutti i documenti pubblicati uno corrisponde meglio (`score` più alto) di quelli vigenti
   * alla data, errore con la data della sua prima versione.
   */
  private async notInForceAt(q: string, day: string, score: number): Promise<void> {
    const docs = (await this.ds.query(
      `SELECT d.id, d.title, d.reference, min(v.valid_from)::text AS valid_from
       FROM documents d JOIN document_versions v ON v.document_id = d.id AND v.status = 'published'
       WHERE d.archived_at IS NULL GROUP BY d.id`,
    )) as { id: string; title: string; reference: string; valid_from: string }[];
    const best = matchDocuments(q, docs)[0];
    if (!best || best.score <= score) return;
    const d = docs.find((x) => x.id === best.id)!;
    throw new NotFoundException(
      `«${d.title}» non ha una versione vigente al ${day}: il testo caricato è vigente dal ${d.valid_from}. Versioni precedenti non disponibili.`,
    );
  }

  // ---------------------------------------------------------------- Normattiva

  /**
   * Legge dal suo URN, scaricata tramite la coda: testo vigente oggi, pubblicato subito. Ancora in coda
   * dopo ADMIN_WAIT_MS → stato e posizione (il download prosegue).
   */
  async addNormattiva(user: JwtOperatorPayload, ref: string, reference?: string): Promise<NormaDetail | NormaQueued> {
    const key = lawKey(ref);
    const existing = key ? await this.ds.getRepository(Document).findOne({ where: { normattivaUrn: key } }) : null;
    if (existing && !existing.archivedAt) throw new ConflictException('Legge già presente');
    const id = await this.lawQueue.enqueue({
      azione: 'scarica',
      chiave: key ?? ref.trim(),
      richiesta: { ref, ...(reference ? { reference } : {}) },
      origine: 'admin',
      richiestoDa: user.username,
    });
    const s = await this.lawQueue.wait(id, ADMIN_WAIT_MS);
    if (s.stato === 'fatto') return this.detail(user, String(s.esito?.['documentId']));
    if (s.stato === 'errore') throw jobError(s);
    return { stato: s.stato, posizione: s.posizione };
  }

  /**
   * Gestore dei lavori `scarica`: crea la legge o la aggiorna. Una legge archiviata torna visibile solo se la
   * chiede qualcuno (admin, assistente), mai dal catalogo o dall'aggiornamento; l'aggiornamento non crea leggi.
   */
  async importLaw(
    ref: string,
    origine: LawJobOrigin,
    by: string,
    reference?: string,
  ): Promise<{ documentId: string | null; nuovo: boolean; aggiornato: boolean }> {
    const docs = this.ds.getRepository(Document);
    const passive = origine === 'catalogo' || origine === 'aggiornamento';
    const none = { documentId: null, nuovo: false, aggiornato: false };
    const key = lawKey(ref);
    if (key) {
      // Prima del download: niente chiamate inutili a Normattiva.
      const pre = await docs.findOne({ where: { normattivaUrn: key } });
      if (pre?.archivedAt && passive) return { documentId: pre.id, nuovo: false, aggiornato: false };
      if (pre && !pre.archivedAt && origine === 'admin') throw new ConflictException('Legge già presente');
      if (!pre && origine === 'aggiornamento') return none;
    }
    const text = await this.normattiva.fetch(ref);
    const existing = await docs.findOne({ where: { normattivaUrn: text.urn } });
    if (existing) {
      if (existing.archivedAt) {
        if (passive) return { documentId: existing.id, nuovo: false, aggiornato: false };
        await docs.update(existing.id, { archivedAt: null });
      } else if (origine === 'admin') {
        throw new ConflictException('Legge già presente');
      }
      // Un permalink con `!vig=` restituisce un testo passato: si riscarica il vigente.
      const aggiornato = await this.syncLaw(existing, /!vig=\d/i.test(ref) ? undefined : text);
      return { documentId: existing.id, nuovo: false, aggiornato };
    }
    if (origine === 'aggiornamento') return none;
    const id = randomUUID();
    let versionId = '';
    try {
      await this.ds.transaction(async (em) => {
        await em.insert(Document, {
          id,
          kind: 'legge',
          title: lawTitle(text.title).slice(0, 500) || text.urn,
          reference: (reference || referenceFromUrn(text.urn)).slice(0, 255),
          source: 'normattiva',
          normattivaUrn: text.urn,
          owner: null,
          createdBy: by,
          archivedAt: null,
          origine: catalogByUrn(text.urn) ? 'catalogo' : origine,
          abrogataDal: null,
        });
        versionId = await this.insertNormattivaVersion(em, id, text, by);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('Legge già presente');
      throw e;
    }
    this.enqueue([versionId]);
    return { documentId: id, nuovo: true, aggiornato: false };
  }

  /** Voci del catalogo per il tipo dell'ente senza documento (archiviate comprese) messe in coda. */
  /** Pagina «Catalogo leggi»: stato di ogni voce per il tipo di ente, leggi chieste dall'assistente, coda. */
  async catalogStatus(): Promise<CatalogResponse> {
    const tipo = (await this.enteTipo()) ?? null;
    const voci = tipo ? catalogFor(tipo) : [...LAW_CATALOG];
    const urns = voci.map((v) => v.urn.toLowerCase());
    const docs = (await this.ds.query(
      `SELECT id, lower(normattiva_urn) AS urn, archived_at IS NOT NULL AS archived, abrogata_dal IS NOT NULL AS abrogata
       FROM documents WHERE lower(normattiva_urn) = ANY($1)`,
      [urns],
    )) as { id: string; urn: string; archived: boolean; abrogata: boolean }[];
    const jobs = (await this.ds.query(
      `SELECT DISTINCT ON (lower(chiave)) lower(chiave) AS urn, stato, ultimo_errore
       FROM law_imports WHERE azione = 'scarica' AND lower(chiave) = ANY($1) ORDER BY lower(chiave), creato DESC`,
      [urns],
    )) as { urn: string; stato: string; ultimo_errore: string | null }[];
    const docBy = new Map(docs.map((d) => [d.urn, d]));
    const jobBy = new Map(jobs.map((j) => [j.urn, j]));
    const status = (urn: string): Pick<CatalogLaw, 'stato' | 'errore' | 'documentId'> => {
      const d = docBy.get(urn);
      const j = jobBy.get(urn);
      if (d && !d.archived) return { stato: d.abrogata ? 'abrogata' : 'presente', errore: null, documentId: d.id };
      if (j && (j.stato === 'in_coda' || j.stato === 'in_corso')) return { stato: j.stato, errore: null, documentId: d?.id ?? null };
      if (d) return { stato: 'archiviata', errore: null, documentId: d.id };
      if (j?.stato === 'errore') return { stato: 'errore', errore: j.ultimo_errore, documentId: null };
      return { stato: 'mancante', errore: null, documentId: null };
    };
    const assistant = (await this.ds.query(
      `SELECT id, reference, title, created_at FROM documents WHERE origine = 'assistente' AND archived_at IS NULL ORDER BY created_at DESC`,
    )) as { id: string; reference: string; title: string; created_at: Date }[];
    return {
      enteTipo: tipo,
      voci: voci.map((v) => ({ key: v.key, estremi: v.estremi, titolo: v.titolo, aree: v.aree, urn: v.urn, ...status(v.urn.toLowerCase()) })),
      scaricateDallAssistente: assistant.map((d) => ({
        documentId: d.id,
        estremi: d.reference,
        titolo: d.title,
        creato: new Date(d.created_at).toISOString(),
      })),
      coda: await this.lawQueue.summary(),
    };
  }

  /** «Riprova errori» della pagina catalogo: rimette in coda i download non riusciti. */
  async retryCatalog(): Promise<{ rimessi: number }> {
    return { rimessi: await this.lawQueue.retryErrors() };
  }

  /** Catalogo per il tipo di ente configurato; tutto il catalogo se il tipo non è impostato. */
  async catalogForEnte(): Promise<LawCatalogEntry[]> {
    const tipo = await this.enteTipo();
    return tipo ? catalogFor(tipo) : [...LAW_CATALOG];
  }

  private async enteTipo(): Promise<EnteTipo | undefined> {
    const [row] = (await this.ds.query(`SELECT value FROM app_settings WHERE key = $1`, [ENTE_KEY])) as { value: { tipo?: EnteTipo } | null }[];
    return row?.value?.tipo;
  }

  async enqueueCatalog(): Promise<number> {
    const tipo = await this.enteTipo();
    if (!tipo) return 0;
    const have = new Set(
      ((await this.ds.query(`SELECT normattiva_urn FROM documents WHERE normattiva_urn IS NOT NULL`)) as { normattiva_urn: string }[]).map(
        (r) => r.normattiva_urn,
      ),
    );
    const missing = catalogFor(tipo).filter((e) => !have.has(e.urn));
    for (const e of missing) {
      await this.lawQueue.enqueue({ azione: 'scarica', chiave: e.urn, richiesta: { ref: e.urn }, origine: 'catalogo', richiestoDa: 'catalogo' });
    }
    return missing.length;
  }

  private async insertNormattivaVersion(em: EntityManager, documentId: string, t: NormattivaText, by: string): Promise<string> {
    const id = randomUUID();
    await em.insert(DocumentVersion, {
      id,
      documentId,
      validFrom: vigenzaDate(t.dataVigenza) ?? todayRome(),
      status: 'published',
      markdown: t.markdown,
      sourceHash: t.sha256,
      sourceMeta: this.normattivaMeta(t),
      original: null,
      originalName: null,
      originalType: null,
      warnings: [],
      createdBy: by,
      publishedAt: new Date(),
    });
    await this.insertChunks(em, id, t.markdown);
    return id;
  }

  private normattivaMeta(t: NormattivaText): Record<string, string | null> {
    return { dataGU: t.dataGU, codiceRedaz: t.codiceRedaz, dataVigenza: t.dataVigenza, url: t.url };
  }

  /**
   * Aggiornamento giornaliero (spec §6): elenco degli atti modificati su Normattiva dall'ultimo controllo
   * riuscito (2 giorni di sovrapposizione) e download, tramite la coda, delle sole leggi presenti nell'elenco.
   * Senza cursore si parte da oggi; cursore fermo da più di AGGIORNAMENTO_MAX_GIORNI → tutte le leggi.
   * Il cursore avanza solo se l'elenco e tutti i download sono riusciti. `tutte` (pulsante dell'admin):
   * tutte le leggi, senza elenco.
   */
  async syncNormattiva(opts: { tutte?: boolean } = {}): Promise<NormaSyncResult> {
    const today = todayRome();
    const result: NormaSyncResult = { checked: 0, updated: 0, errors: [] };
    const [row] = (await this.ds.query(`SELECT value FROM app_settings WHERE key = $1`, [UPDATE_CURSOR_KEY])) as {
      value: { ultimoControllo?: string } | null;
    }[];
    const last = row?.value?.ultimoControllo;
    if (!last && !opts.tutte) {
      await this.saveCursor(today);
      return result;
    }
    const laws = (await this.ds.query(
      `SELECT d.id, d.title, d.normattiva_urn AS urn,
         (SELECT v.source_meta->>'codiceRedaz' FROM document_versions v WHERE v.document_id = d.id AND v.status = 'published'
          ORDER BY v.valid_from DESC NULLS LAST LIMIT 1) AS codice
       FROM documents d
       WHERE d.source = 'normattiva' AND d.normattiva_urn IS NOT NULL AND d.archived_at IS NULL AND d.abrogata_dal IS NULL
       ORDER BY d.title`,
    )) as { id: string; title: string; urn: string; codice: string | null }[];
    let targets = laws;
    if (!opts.tutte && last && daysBetween(last, today) <= AGGIORNAMENTO_MAX_GIORNI) {
      const dal = addDays(last, -AGGIORNAMENTO_SOVRAPPOSIZIONE);
      const id = await this.lawQueue.enqueue({ azione: 'aggiornati', chiave: `${dal}..${today}`, richiesta: { dal, al: today }, origine: 'aggiornamento' });
      const s = await this.lawQueue.wait(id, SYNC_WAIT_MS);
      if (s.stato !== 'fatto') {
        result.errors.push({ title: 'Elenco degli atti aggiornati', error: s.errore ?? 'Normattiva non ha risposto in tempo' });
        return result;
      }
      const atti = (s.esito?.['atti'] ?? []) as NormattivaUpdated[];
      const urns = new Set(atti.map((a) => a.urn).filter(Boolean));
      const codes = new Set(atti.map((a) => a.codiceRedaz).filter(Boolean));
      targets = laws.filter((l) => urns.has(l.urn) || (l.codice !== null && codes.has(l.codice)));
    }
    const jobs = await Promise.all(
      targets.map(async (l) => ({
        law: l,
        id: await this.lawQueue.enqueue({ azione: 'scarica', chiave: l.urn, richiesta: { ref: l.urn }, origine: 'aggiornamento', richiestoDa: 'normattiva' }),
      })),
    );
    let transient = 0;
    for (const { law, id } of jobs) {
      result.checked++;
      const s = await this.lawQueue.wait(id, SYNC_WAIT_MS);
      if (s.stato === 'fatto') {
        if (s.esito?.['aggiornato']) result.updated++;
      } else {
        const error = s.errore ?? 'download non concluso';
        this.log.warn(`Aggiornamento di «${law.title}» non riuscito: ${error}`);
        result.errors.push({ title: law.title, error });
        // 4xx (atto sparito o cambiato su Normattiva): riprovare domani non serve, il cursore può avanzare.
        const status = Number(s.esito?.['status']);
        if (!(s.stato === 'errore' && status >= 400 && status < 500)) transient++;
      }
    }
    if (!transient) await this.saveCursor(today);
    return result;
  }

  /** Giro completo avviato da «Aggiorna ora» (admin): in background, l'avanzamento si vede nel Catalogo leggi. */
  lastFullSync: Promise<NormaSyncResult | null> = Promise.resolve(null);

  async startFullSync(): Promise<NormaSyncStarted> {
    const [{ n }] = (await this.ds.query(
      `SELECT count(*)::int AS n FROM documents
       WHERE source = 'normattiva' AND normattiva_urn IS NOT NULL AND archived_at IS NULL AND abrogata_dal IS NULL`,
    )) as { n: number }[];
    this.lastFullSync = this.syncNormattiva({ tutte: true }).catch((e: unknown) => {
      this.log.error(`Aggiornamento completo non riuscito: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    });
    return { leggi: n };
  }

  /**
   * Turno di un controllo programmato (`aggiornamento`, `abrogazioni`) per il giorno dato: con più istanze lo
   * prende una sola, le altre non aspettano la coda per niente.
   */
  async claimTurn(kind: string, day = todayRome()): Promise<boolean> {
    const rows = (await this.ds.query(
      `INSERT INTO app_settings (key, value, updated_by) VALUES ($1, $2, 'normattiva')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
         WHERE app_settings.value->>'giorno' IS DISTINCT FROM EXCLUDED.value->>'giorno'
       RETURNING key`,
      [`normattiva.turno.${kind}`, JSON.stringify({ giorno: day })],
    )) as unknown[];
    return rows.length > 0;
  }

  /** Controllo settimanale delle abrogazioni: un lavoro `stato` per legge Normattiva presente. */
  async checkRepeals(): Promise<{ controllate: number; abrogate: number }> {
    const laws = (await this.ds.query(
      `SELECT id, normattiva_urn AS urn FROM documents WHERE source = 'normattiva' AND normattiva_urn IS NOT NULL AND archived_at IS NULL`,
    )) as { id: string; urn: string }[];
    const ids = await Promise.all(
      laws.map((l) => this.lawQueue.enqueue({ azione: 'stato', chiave: l.urn, richiesta: { urn: l.urn }, origine: 'aggiornamento', richiestoDa: 'normattiva' })),
    );
    let abrogate = 0;
    for (const id of ids) {
      const s = await this.lawQueue.wait(id, SYNC_WAIT_MS);
      if (s.stato === 'fatto' && s.esito?.['vigente'] === false) abrogate++;
    }
    return { controllate: laws.length, abrogate };
  }

  /** Gestore dei lavori `stato`: abrogata su Normattiva → `abrogata_dal`; di nuovo vigente → visibile. */
  private async checkRepeal(urn: string): Promise<{ vigente: boolean }> {
    const { candidati } = await this.normattiva.resolve({ urn });
    const same = candidati.find((c) => c.urn === urn);
    if (!same) throw new NotFoundException('atto non trovato su Normattiva: stato invariato');
    await this.ds.query(
      same.vigente
        ? `UPDATE documents SET abrogata_dal = NULL WHERE normattiva_urn = $1 AND abrogata_dal IS NOT NULL`
        : `UPDATE documents SET abrogata_dal = $2 WHERE normattiva_urn = $1 AND abrogata_dal IS NULL`,
      same.vigente ? [urn] : [urn, todayRome()],
    );
    return { vigente: same.vigente };
  }

  private async saveCursor(day: string): Promise<void> {
    await this.ds.query(
      `INSERT INTO app_settings (key, value, updated_by) VALUES ($1, $2, 'normattiva')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [UPDATE_CURSOR_KEY, JSON.stringify({ ultimoControllo: day })],
    );
  }

  private async syncLaw(doc: Document, fetched?: NormattivaText): Promise<boolean> {
    const text = fetched ?? (await this.normattiva.fetch(doc.normattivaUrn!));
    const versions = this.ds.getRepository(DocumentVersion);
    const latest = await versions.findOne({ where: { documentId: doc.id, status: 'published' }, order: { validFrom: 'DESC' } });
    // Versione scaricata senza data di vigenza (valid_from = giorno del download): quando Normattiva la indica,
    // l'inizio si corregge, purché resti dopo la versione precedente.
    const start = latest ? await this.knownStart(doc.id, latest, text) : null;
    if (latest?.sourceHash === text.sha256) {
      if (!start) return false;
      await versions.update(latest.id, { validFrom: start, sourceMeta: this.normattivaMeta(text) });
      return true;
    }
    const validFrom = vigenzaDate(text.dataVigenza) ?? todayRome();
    let versionId = '';
    await this.ds.transaction(async (em) => {
      if (latest?.validFrom && validFrom <= latest.validFrom) {
        await em.update(DocumentVersion, latest.id, {
          markdown: text.markdown,
          sourceHash: text.sha256,
          sourceMeta: this.normattivaMeta(text),
          ...(start ? { validFrom: start } : {}),
        });
        await this.replaceChunks(em, latest.id, text.markdown);
        versionId = latest.id;
      } else {
        versionId = await this.insertNormattivaVersion(em, doc.id, text, 'normattiva');
      }
    });
    this.enqueue([versionId]);
    return true;
  }

  /** Inizio vero della versione `latest` scaricata senza data, se ora noto e successivo alla versione precedente. */
  private async knownStart(documentId: string, latest: DocumentVersion, text: NormattivaText): Promise<string | null> {
    const real = vigenzaDate(text.dataVigenza);
    if (!real || !latest.validFrom || vigenzaDate(latest.sourceMeta?.['dataVigenza']) || real >= latest.validFrom) return null;
    const [prev] = (await this.ds.query(
      `SELECT valid_from::text AS d FROM document_versions WHERE document_id = $1 AND status = 'published' AND valid_from < $2
       ORDER BY valid_from DESC LIMIT 1`,
      [documentId, latest.validFrom],
    )) as { d: string }[];
    return !prev || real > prev.d ? real : null;
  }

  // ---------------------------------------------------------------- regolamenti

  /** File → bozza in Markdown, da rivedere e pubblicare. */
  async upload(user: JwtOperatorPayload, file: UploadedDoc | undefined, documentId?: string, kind: 'regolamento' | 'piano' = 'regolamento'): Promise<NormaDraft> {
    if (!file?.buffer?.length) throw new BadRequestException('File mancante');
    const docs = this.ds.getRepository(Document);
    let doc: Document | null = null;
    if (documentId) {
      doc = await docs.findOne({ where: { id: documentId } });
      if (!doc || doc.archivedAt) throw new NotFoundException('Documento non trovato');
      if (doc.source !== 'upload') throw new BadRequestException('Le leggi si aggiornano da Normattiva');
    }
    const { markdown, warnings } = await this.docgen.markdown({ name: file.originalname, data: file.buffer });
    const versionId = randomUUID();
    await this.ds.transaction(async (em) => {
      if (!doc) {
        doc = {
          id: randomUUID(),
          kind,
          title: (titleOf(markdown) ?? file.originalname.replace(/\.[^.]+$/, '')).slice(0, 500),
          reference: '',
          source: 'upload',
          normattivaUrn: null,
          owner: null,
          createdBy: user.username,
          createdAt: new Date(),
          archivedAt: null,
          origine: null,
          abrogataDal: null,
        };
        await em.insert(Document, doc);
      }
      await em.insert(DocumentVersion, {
        id: versionId,
        documentId: doc.id,
        validFrom: null,
        status: 'draft',
        markdown,
        sourceHash: sha256(file.buffer),
        sourceMeta: {},
        original: file.buffer,
        originalName: file.originalname.slice(0, 255),
        originalType: extensionOf(file.originalname).slice(1) || null,
        warnings,
        createdBy: user.username,
        publishedAt: null,
      });
    });
    return this.version(versionId);
  }

  private async draftOrFail(id: string): Promise<DocumentVersion> {
    const v = await this.ds.getRepository(DocumentVersion).findOne({ where: { id } });
    if (!v) throw new NotFoundException('Versione non trovata');
    if (v.status !== 'draft') throw new ConflictException('Versione già pubblicata: caricare una nuova versione');
    return v;
  }

  /** Bozza bloccata per la transazione: modifica e pubblicazione non si sovrappongono. */
  private async lockDraft(em: EntityManager, id: string): Promise<DocumentVersion> {
    const v = await em.findOne(DocumentVersion, { where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!v) throw new NotFoundException('Versione non trovata');
    if (v.status !== 'draft') throw new ConflictException('Versione già pubblicata: caricare una nuova versione');
    return v;
  }

  async updateDraft(id: string, dto: { title?: string; reference?: string; validFrom?: string; markdown?: string }): Promise<NormaDraft> {
    await this.ds.transaction(async (em) => {
      const v = await this.lockDraft(em, id);
      if (dto.validFrom !== undefined) {
        const [linked] = (await em.query(
          `SELECT to_char(valid_from, 'YYYY-MM-DD') AS d FROM source_versions WHERE document_version_id = $1`,
          [id],
        )) as { d: string }[];
        if (linked && linked.d !== dto.validFrom) {
          throw new ConflictException(`Data di vigenza gestita dalla fonte (dal ${linked.d}): modificarla dalla versione della fonte`);
        }
      }
      if (dto.title !== undefined || dto.reference !== undefined) {
        await em.update(Document, v.documentId, {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.reference !== undefined ? { reference: dto.reference } : {}),
        });
      }
      if (dto.validFrom !== undefined || dto.markdown !== undefined) {
        await em.update(DocumentVersion, { id, status: 'draft' }, {
          ...(dto.validFrom !== undefined ? { validFrom: dto.validFrom } : {}),
          ...(dto.markdown !== undefined ? { markdown: dto.markdown } : {}),
        });
      }
    });
    return this.version(id);
  }

  async publish(id: string): Promise<NormaPublishResult> {
    let chunks = 0;
    let validFrom: string | null = null;
    try {
      await this.ds.transaction(async (em) => {
        const v = await this.lockDraft(em, id);
        validFrom = v.validFrom;
        if (!v.validFrom) throw new BadRequestException('Indicare la data da cui il testo è vigente');
        const clash = await em.findOne(DocumentVersion, {
          select: { id: true },
          where: { documentId: v.documentId, validFrom: v.validFrom!, status: 'published' },
          lock: { mode: 'pessimistic_write' },
        });
        if (clash) {
          // Testo corretto di una versione fonte: la bozza collegata sostituisce il testo pubblicato della stessa data
          // rimasto scollegato (ricollegando la versione fonte). Negli altri casi le due versioni sarebbero in conflitto.
          const [link] = (await em.query(
            `SELECT EXISTS (SELECT 1 FROM source_versions WHERE document_version_id = $1) AS draft_linked,
                    EXISTS (SELECT 1 FROM source_versions WHERE document_version_id = $2) AS old_linked`,
            [id, clash.id],
          )) as { draft_linked: boolean; old_linked: boolean }[];
          if (!link?.draft_linked || link.old_linked) throw new ConflictException(`Esiste già una versione vigente dal ${v.validFrom}`);
          await em.delete(DocumentVersion, { id: clash.id });
        }
        const updated = await em.update(DocumentVersion, { id, status: 'draft' }, { status: 'published', publishedAt: new Date() });
        if (!updated.affected) throw new ConflictException('Versione già pubblicata');
        chunks = await this.insertChunks(em, id, v.markdown);
        if (chunks === 0) throw new BadRequestException('Nessun testo da pubblicare');
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(`Esiste già una versione vigente dal ${validFrom}`);
      throw e;
    }
    this.enqueue([id]);
    return { versionId: id, chunks };
  }

  async deleteDraft(id: string): Promise<void> {
    const v = await this.draftOrFail(id);
    await this.ds.transaction(async (em) => {
      await em.delete(DocumentVersion, { id, status: 'draft' });
      if (!(await em.exists(DocumentVersion, { where: { documentId: v.documentId } }))) await em.delete(Document, v.documentId);
    });
  }

  async archive(id: string): Promise<void> {
    const res = await this.ds.getRepository(Document).update({ id, archivedAt: IsNull() }, { archivedAt: new Date() });
    if (!res.affected) throw new NotFoundException('Documento non trovato');
  }

  // ---------------------------------------------------------------- chunk ed embedding

  /**
   * Passaggi di una versione rifatti dal Markdown, con la riga della versione bloccata (sync e riclassificazione
   * in parallelo, più repliche). Gli embedding dei passaggi con stesso titolo e testo restano: in coda solo i nuovi.
   */
  private async replaceChunks(em: EntityManager, versionId: string, markdown: string): Promise<number> {
    await em.query(`SELECT id FROM document_versions WHERE id = $1 FOR UPDATE`, [versionId]);
    const old = (await em.query(
      `SELECT heading, text, embedding::text AS e, embedding_model AS m FROM document_chunks WHERE version_id = $1 AND embedding IS NOT NULL`,
      [versionId],
    )) as { heading: string; text: string; e: string; m: string | null }[];
    await em.delete(DocumentChunk, { versionId });
    const rows = await this.insertChunkRows(em, versionId, markdown);
    const key = (heading: string, text: string) => `${heading}\u0000${text}`;
    const kept = new Map(old.map((o) => [key(o.heading, o.text), o]));
    const reuse = rows.flatMap((r) => {
      const o = kept.get(key(r.heading, r.text));
      return o ? [{ id: r.id, e: o.e, m: o.m }] : [];
    });
    if (reuse.length) {
      await em.query(
        `UPDATE document_chunks c SET embedding = u.e::vector, embedding_model = u.m
         FROM unnest($1::uuid[], $2::text[], $3::varchar[]) AS u(id, e, m) WHERE c.id = u.id`,
        [reuse.map((r) => r.id), reuse.map((r) => r.e), reuse.map((r) => r.m)],
      );
    }
    return rows.length;
  }

  /** Passaggi di una versione pubblicata importata da un'altra istanza (stessa suddivisione della pubblicazione). */
  async importChunks(em: EntityManager, versionId: string, markdown: string): Promise<number> {
    return this.insertChunks(em, versionId, markdown);
  }

  /** Embedding in background delle versioni importate, dopo il commit. */
  queueEmbeddings(versionIds: string[]): void {
    this.enqueue(versionIds);
  }

  private async insertChunks(em: EntityManager, versionId: string, markdown: string): Promise<number> {
    return (await this.insertChunkRows(em, versionId, markdown)).length;
  }

  private async insertChunkRows(em: EntityManager, versionId: string, markdown: string): Promise<{ id: string; heading: string; text: string }[]> {
    const rows = chunkMarkdown(markdown).map((c) => ({
      id: randomUUID(),
      versionId,
      ordinal: c.ordinal,
      heading: c.heading,
      article: c.article?.slice(0, 32) ?? null,
      text: c.text,
      scope: c.scope,
      annex: c.annex?.slice(0, 32) ?? null,
      embedding: null,
      embeddingModel: null,
    }));
    for (let i = 0; i < rows.length; i += INSERT_BATCH) await em.insert(DocumentChunk, rows.slice(i, i + INSERT_BATCH));
    return rows;
  }

  /**
   * Passaggi rifatti con il chunker attuale (CHUNKER_VERSION in app_settings `norme.chunker`).
   * Stessi testi nello stesso ordine → solo heading/articolo/scope/allegato, embedding conservati;
   * testi diversi → passaggi sostituiti ed embedding in coda.
   */
  async reclassify(): Promise<{ versions: number; replaced: number }> {
    const [setting] = (await this.ds.query(`SELECT value FROM app_settings WHERE key = $1`, [CHUNKER_KEY])) as { value: unknown }[];
    if (typeof setting?.value === 'number' && setting.value >= CHUNKER_VERSION) return { versions: 0, replaced: 0 };
    const versions = (await this.ds.query(`SELECT id FROM document_versions WHERE status = 'published' ORDER BY id`)) as { id: string }[];
    const replaced: string[] = [];
    for (const v of versions) {
      await this.ds.transaction(async (em) => {
        // Markdown riletto con la riga bloccata: un aggiornamento in corso finisce prima, mai testo vecchio rimesso.
        const [row] = (await em.query(`SELECT markdown FROM document_versions WHERE id = $1 FOR UPDATE`, [v.id])) as { markdown: string }[];
        if (!row) return;
        const old = (await em.query(`SELECT id, text FROM document_chunks WHERE version_id = $1 ORDER BY ordinal`, [v.id])) as { id: string; text: string }[];
        const fresh = chunkMarkdown(row.markdown);
        if (old.length === fresh.length && old.every((o, i) => o.text === fresh[i]!.text)) {
          await em.query(
            `UPDATE document_chunks c SET heading = u.heading, article = u.article, scope = u.scope, annex = u.annex
             FROM unnest($1::uuid[], $2::text[], $3::varchar[], $4::varchar[], $5::varchar[]) AS u(id, heading, article, scope, annex)
             WHERE c.id = u.id`,
            [
              old.map((o) => o.id),
              fresh.map((c) => c.heading),
              fresh.map((c) => c.article?.slice(0, 32) ?? null),
              fresh.map((c) => c.scope),
              fresh.map((c) => c.annex?.slice(0, 32) ?? null),
            ],
          );
        } else {
          await this.replaceChunks(em, v.id, row.markdown);
          replaced.push(v.id);
        }
      });
    }
    await this.ds.query(
      `INSERT INTO app_settings (key, value, updated_by) VALUES ($1, $2::jsonb, 'sistema')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = 'sistema'`,
      [CHUNKER_KEY, JSON.stringify(CHUNKER_VERSION)],
    );
    this.enqueue(replaced);
    if (versions.length) this.log.log(`Passaggi riclassificati: ${versions.length} versioni, ${replaced.length} rifatte`);
    return { versions: versions.length, replaced: replaced.length };
  }

  /** Ricalcolo degli embedding mancanti o di un altro modello (cambio di LLM_EMBED_MODEL). */
  async reembed(): Promise<{ chunks: number }> {
    if (!this.llm.embedModel) throw new BadRequestException('LLM_EMBED_MODEL non configurato');
    const rows = (await this.ds.query(
      `SELECT c.version_id, count(*)::int AS n FROM document_chunks c
       WHERE c.embedding IS NULL OR c.embedding_model IS DISTINCT FROM $1 GROUP BY c.version_id`,
      [this.llm.embedModel],
    )) as { version_id: string; n: number }[];
    this.enqueue(rows.map((r) => r.version_id));
    return { chunks: rows.reduce((s, r) => s + r.n, 0) };
  }

  private enqueue(versionIds: string[]): void {
    if (!this.llm.embedModel || versionIds.length === 0) return;
    this.queue = this.queue
      .then(() => this.embedVersions(versionIds))
      .catch((e: unknown) => this.log.warn(`Embedding non riuscito: ${e instanceof Error ? e.message : String(e)}`));
  }

  /** Embedding dei chunk senza vettore del modello attuale; un errore salta solo la sua versione. */
  private async embedVersions(versionIds: string[]): Promise<void> {
    const model = this.llm.embedModel;
    for (const versionId of versionIds) {
      const chunks = (await this.ds.query(
        `SELECT c.id, d.title, c.heading, c.text FROM document_chunks c
         JOIN document_versions v ON v.id = c.version_id JOIN documents d ON d.id = v.document_id
         WHERE c.version_id = $1 AND (c.embedding IS NULL OR c.embedding_model IS DISTINCT FROM $2)
         ORDER BY c.ordinal`,
        [versionId, model],
      )) as { id: string; title: string; heading: string; text: string }[];
      try {
        for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
          if (this.stopping) return;
          const batch = chunks.slice(i, i + EMBED_BATCH);
          const vectors = await this.llm.embed(batch.map((c) => `${c.title}\n${c.heading}\n${c.text}`));
          await this.ds.query(
            `UPDATE document_chunks c SET embedding = u.e::vector, embedding_model = $3
             FROM unnest($1::uuid[], $2::text[]) AS u(id, e) WHERE c.id = u.id`,
            [batch.map((c) => c.id), vectors.map((v) => `[${v.join(',')}]`), model],
          );
        }
      } catch (e) {
        // Una versione che il modello rifiuta non ferma le altre.
        this.log.warn(`Embedding della versione ${versionId} non riuscito: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
}
