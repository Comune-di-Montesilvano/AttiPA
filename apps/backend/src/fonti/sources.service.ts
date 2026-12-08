import { itDate } from './checklist.js';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, In, IsNull, Not, type EntityManager } from 'typeorm';
import type { Fonte, FonteVersione } from '@attipa/shared-types';
import { DocumentVersion } from '../entities/document-version.entity.js';
import { Document } from '../entities/document.entity.js';
import { SourceVersion } from '../entities/source-version.entity.js';
import { Source } from '../entities/source.entity.js';
import { catalogEntry } from './catalog.js';
import type { PatchSourceDto, SourceDto, SourceVersionDto } from './dto/fonti.dto.js';
import { checkRange, isUniqueViolation } from './fonti.service.js';
import { addDays } from './resolve.js';

/** Tipi di documento collegabili a una fonte con testo. */
const LINKABLE_KINDS = new Set(['piano', 'regolamento']);

const sourceInfo = (s: Source, versionCount: number, documentArchived = false): Fonte => ({
  id: s.id,
  catalogKey: s.catalogKey,
  name: s.name,
  area: s.area,
  validity: s.validity,
  textRequired: s.textRequired,
  notApplicableReason: s.notApplicableReason,
  atUrl: s.atUrl,
  documentId: s.documentId,
  documentArchived: !!s.documentId && documentArchived,
  versionCount,
});

const versionInfo = (v: SourceVersion, docStatus: string | null): FonteVersione => ({
  id: v.id,
  sourceId: v.sourceId,
  periodFrom: v.periodFrom,
  periodTo: v.periodTo,
  organ: v.organ,
  number: v.number,
  register: v.register,
  registerUnit: v.registerUnit,
  actDate: v.actDate,
  executiveDate: v.executiveDate,
  validFrom: v.validFrom,
  validTo: v.validTo,
  subject: v.subject,
  atUrl: v.atUrl,
  documentVersionId: v.documentVersionId,
  documentVersionStatus: docStatus,
  replacesId: v.replacesId,
  notes: v.notes,
});

/** Fonti e versioni: regole di validità per tipo, sotto lock della fonte. */
@Injectable()
export class SourcesService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async list(): Promise<Fonte[]> {
    const sources = await this.ds.getRepository(Source).find({ order: { area: 'ASC', name: 'ASC' } });
    const counts = (await this.ds.query(`SELECT source_id, count(*)::int AS n FROM source_versions GROUP BY source_id`)) as { source_id: string; n: number }[];
    const by = new Map(counts.map((c) => [c.source_id, c.n]));
    const archived = new Set(
      ((await this.ds.query(`SELECT id FROM documents WHERE archived_at IS NOT NULL`)) as { id: string }[]).map((d) => d.id),
    );
    return sources.map((s) => sourceInfo(s, by.get(s.id) ?? 0, !!s.documentId && archived.has(s.documentId)));
  }

  private async count(em: EntityManager, id: string): Promise<number> {
    return em.getRepository(SourceVersion).countBy({ sourceId: id });
  }

  async create(dto: SourceDto, user: string): Promise<Fonte> {
    let fields: Pick<Source, 'catalogKey' | 'name' | 'area' | 'validity' | 'textRequired'>;
    if (dto.catalogKey) {
      const e = catalogEntry(dto.catalogKey);
      if (!e) throw new BadRequestException(`Voce di catalogo sconosciuta: ${dto.catalogKey}`);
      if (e.validita === 'incarico') throw new BadRequestException(`${e.nome}: gli incarichi si gestiscono in /fonti/incarichi`);
      fields = { catalogKey: e.key, name: e.nome, area: e.area, validity: e.validita, textRequired: e.testo === 'richiesto' };
    } else {
      if (dto.validity === 'incarico') throw new BadRequestException('Gli incarichi si gestiscono in /fonti/incarichi');
      fields = { catalogKey: null, name: dto.name!, area: dto.area!, validity: dto.validity!, textRequired: dto.textRequired ?? false };
    }
    const s = Object.assign(new Source(), { id: randomUUID(), ...fields, notApplicableReason: null, atUrl: null, documentId: null, createdBy: user, updatedBy: null });
    try {
      await this.ds.transaction(async (em) => {
        if (!s.catalogKey) {
          s.name = s.name.trim().replace(/\s+/g, ' ');
          await em.query(`SELECT pg_advisory_xact_lock(hashtext('sources:proprie'))`);
          const twin = (await em.query(`SELECT 1 FROM sources WHERE catalog_key IS NULL AND lower(regexp_replace(trim(name), '\\s+', ' ', 'g')) = lower($1)`, [s.name])) as unknown[];
          if (twin.length) throw new ConflictException(`Fonte già presente: ${s.name}`);
        }
        await em.getRepository(Source).insert(s);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(`Fonte già presente: ${fields.name}`);
      throw e;
    }
    return sourceInfo(s, 0);
  }

  async patch(id: string, dto: PatchSourceDto, user: string): Promise<Fonte> {
    return this.ds.transaction(async (em) => {
      const s = await em.getRepository(Source).findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!s) throw new NotFoundException('Fonte non trovata');
      if (dto.notApplicableReason !== undefined) s.notApplicableReason = dto.notApplicableReason || null;
      if (dto.atUrl !== undefined) s.atUrl = dto.atUrl || null;
      if (dto.documentId !== undefined && dto.documentId !== s.documentId) {
        if (dto.documentId !== null) {
          const doc = await em.getRepository(Document).findOneBy({ id: dto.documentId });
          if (!doc || doc.archivedAt) throw new BadRequestException('Documento non trovato');
          if (!LINKABLE_KINDS.has(doc.kind)) throw new BadRequestException('Si collegano solo documenti di tipo piano o regolamento');
        }
        const current = s.documentId ? await em.getRepository(Document).findOneBy({ id: s.documentId }) : null;
        const linkedVersions = { sourceId: id, documentVersionId: Not(IsNull()) };
        if (dto.documentId === null && current?.archivedAt) {
          // Documento archiviato: testi non più usati, collegamenti tolti insieme al documento.
          await em.getRepository(SourceVersion).update(linkedVersions, { documentVersionId: null, updatedBy: user });
        } else if (await em.getRepository(SourceVersion).exists({ where: linkedVersions })) {
          throw new ConflictException('Versioni collegate al documento attuale: scollegarle prima di cambiare documento');
        }
        if (dto.documentId && (await em.getRepository(Source).exists({ where: { documentId: dto.documentId, id: Not(id) } }))) {
          throw new ConflictException('Documento già collegato a un\'altra fonte');
        }
        s.documentId = dto.documentId;
      }
      s.updatedBy = user;
      await em.getRepository(Source).save(s);
      const doc = s.documentId ? await em.getRepository(Document).findOneBy({ id: s.documentId }) : null;
      return sourceInfo(s, await this.count(em, id), !!doc?.archivedAt);
    }).catch((e: unknown) => {
      if (isUniqueViolation(e)) throw new ConflictException('Documento già collegato a un\'altra fonte');
      throw e;
    });
  }

  async remove(id: string): Promise<void> {
    await this.ds.transaction(async (em) => {
      const s = await em.getRepository(Source).findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!s) throw new NotFoundException('Fonte non trovata');
      if ((await this.count(em, id)) > 0) throw new ConflictException('La fonte ha versioni: cancellarle prima');
      await em.getRepository(Source).delete({ id });
    });
  }

  // ------------------------------------------------------------ versioni

  async versions(id: string): Promise<FonteVersione[]> {
    if (!(await this.ds.getRepository(Source).existsBy({ id }))) throw new NotFoundException('Fonte non trovata');
    const vs = await this.ds.getRepository(SourceVersion).find({ where: { sourceId: id }, order: { validFrom: 'DESC', createdAt: 'DESC' } });
    return this.withStatus(vs);
  }

  private async withStatus(vs: SourceVersion[]): Promise<FonteVersione[]> {
    const ids = vs.map((v) => v.documentVersionId).filter((x): x is string => !!x);
    const rows = ids.length ? await this.ds.getRepository(DocumentVersion).find({ select: { id: true, status: true }, where: { id: In(ids) } }) : [];
    const st = new Map(rows.map((r) => [r.id, r.status as string]));
    return vs.map((v) => versionInfo(v, v.documentVersionId ? (st.get(v.documentVersionId) ?? null) : null));
  }

  async createVersion(sourceId: string, dto: SourceVersionDto, user: string): Promise<FonteVersione> {
    const v = await this.write(sourceId, null, dto, user);
    return (await this.withStatus([v]))[0]!;
  }

  async updateVersion(id: string, dto: SourceVersionDto, user: string): Promise<FonteVersione> {
    const cur = await this.ds.getRepository(SourceVersion).findOneBy({ id });
    if (!cur) throw new NotFoundException('Versione non trovata');
    const v = await this.write(cur.sourceId, id, dto, user);
    return (await this.withStatus([v]))[0]!;
  }

  async deleteVersion(id: string): Promise<void> {
    const cur = await this.ds.getRepository(SourceVersion).findOneBy({ id });
    if (!cur) throw new NotFoundException('Versione non trovata');
    await this.ds.transaction(async (em) => {
      const s = await em.getRepository(Source).findOne({ where: { id: cur.sourceId }, lock: { mode: 'pessimistic_write' } });
      const v = await em.getRepository(SourceVersion).findOneBy({ id });
      if (!s || !v) throw new NotFoundException('Versione non trovata');
      if (s.validity === 'continua') {
        // La precedente chiusa automaticamente da questa torna a coprire il suo periodo (non quelle chiuse a mano).
        await em.getRepository(SourceVersion).update({ sourceId: s.id, closedById: id }, { validTo: v.validTo, closedById: v.closedById });
      }
      await em.getRepository(SourceVersion).update({ replacesId: id }, { replacesId: null });
      await em.getRepository(SourceVersion).delete({ id });
    });
  }

  /** Creazione (`id` null) o modifica di una versione, con le regole del tipo di validità della fonte. */
  private async write(sourceId: string, id: string | null, dto: SourceVersionDto, user: string): Promise<SourceVersion> {
    checkRange(dto.validFrom, dto.validTo);
    if (dto.executiveDate && dto.executiveDate < dto.actDate) throw new BadRequestException("L'esecutività precede la data dell'atto");
    try {
      return await this.ds.transaction(async (em) => {
        const s = await em.getRepository(Source).findOne({ where: { id: sourceId }, lock: { mode: 'pessimistic_write' } });
        if (!s) throw new NotFoundException('Fonte non trovata');
        const repo = em.getRepository(SourceVersion);
        const all = await repo.findBy({ sourceId });
        const cur = id ? all.find((o) => o.id === id) : undefined;
        if (id && !cur) throw new NotFoundException('Versione non trovata');
        const others = all.filter((o) => o.id !== id);
        const selfId = id ?? randomUUID();

        let periodFrom: number | null = null;
        let periodTo: number | null = null;
        if (s.validity !== 'continua') {
          if (dto.periodFrom === undefined || dto.periodFrom === null) {
            throw new BadRequestException(s.validity === 'periodo' ? 'Indicare il primo anno del periodo' : "Indicare l'esercizio");
          }
          periodFrom = dto.periodFrom;
          if (s.validity === 'periodo') {
            const anni = (s.catalogKey && catalogEntry(s.catalogKey)?.periodoAnni) || 1;
            periodTo = dto.periodTo ?? periodFrom + anni - 1;
            if (periodTo < periodFrom) throw new BadRequestException("L'ultimo anno del periodo precede il primo");
          }
        }

        if (dto.replacesId) {
          const r = others.find((o) => o.id === dto.replacesId);
          if (!r) throw new BadRequestException('La versione sostituita deve essere della stessa fonte');
        }

        let closePrevious: SourceVersion | null = null;
        // In modifica, la precedente chiusa da questa versione segue la nuova data di inizio.
        const chained = cur ? others.find((o) => o.closedById === cur.id) : undefined;
        if (s.validity === 'continua') {
          const end = (v: { validTo: string | null }) => v.validTo ?? '9999-12-31';
          const newEnd = dto.validTo ?? '9999-12-31';
          for (const o of others) {
            const overlaps = o.validFrom <= newEnd && dto.validFrom <= end(o);
            if (!overlaps) continue;
            // Alla creazione la versione aperta precedente si chiude il giorno prima della nuova.
            if (!closePrevious && o.validFrom < dto.validFrom && (id ? o.id === chained?.id : !o.validTo)) {
              closePrevious = o;
              continue;
            }
            throw new ConflictException(`Si sovrappone alla versione n. ${o.number} in vigore dal ${itDate(o.validFrom)}`);
          }
          // Inizio spostato in avanti: la precedente concatenata copre il periodo liberato.
          if (!closePrevious && chained && chained.validFrom < dto.validFrom) closePrevious = chained;
        }
        if (s.validity === 'periodo' || s.validity === 'atto_annuale') {
          const twin = others.find((o) => o.periodFrom === periodFrom && o.validFrom === dto.validFrom);
          if (twin) throw new ConflictException(`Esiste già la versione n. ${twin.number} dello stesso periodo con effetto dal ${dto.validFrom}`);
        }
        if (s.validity === 'atto_annuale') {
          const same = others.filter((o) => o.periodFrom === periodFrom);
          if (same.length && !same.some((o) => o.id === dto.replacesId) && !same.some((o) => o.replacesId === selfId)) {
            throw new ConflictException(`Esiste già un atto per l'esercizio ${periodFrom}: indicare quale sostituisce`);
          }
        }

        let documentVersionId: string | null = dto.documentVersionId ?? null;
        if (documentVersionId) {
          const dv = await em.getRepository(DocumentVersion).findOneBy({ id: documentVersionId });
          if (!dv || !s.documentId || dv.documentId !== s.documentId) {
            throw new BadRequestException('La versione di documento deve essere del documento collegato alla fonte');
          }
          const user = others.find((o) => o.documentVersionId === documentVersionId);
          if (user) throw new ConflictException(`Testo già collegato alla versione n. ${user.number} del ${user.validFrom}`);
        } else {
          documentVersionId = null;
        }

        const fields = {
          periodFrom,
          periodTo,
          organ: dto.organ,
          number: dto.number,
          register: dto.register ?? 'generale',
          registerUnit: dto.register === 'settore' ? (dto.registerUnit ?? null) : null,
          actDate: dto.actDate,
          executiveDate: dto.executiveDate ?? null,
          validFrom: dto.validFrom,
          validTo: dto.validTo ?? null,
          subject: dto.subject ?? '',
          atUrl: dto.atUrl ?? null,
          documentVersionId,
          replacesId: dto.replacesId ?? null,
          closedById: cur && (dto.validTo ?? null) === cur.validTo ? cur.closedById : null,
          notes: dto.notes ?? '',
          updatedBy: id ? user : null,
        };
        let saved: SourceVersion;
        if (id) {
          await repo.update({ id }, fields);
          saved = (await repo.findOneBy({ id }))!;
        } else {
          saved = Object.assign(new SourceVersion(), { id: selfId, sourceId, ...fields, createdBy: user });
          await repo.insert(saved);
          saved = (await repo.findOneBy({ id: selfId }))!;
        }
        // Chiusura dopo il salvataggio: closed_by_id punta alla versione appena scritta.
        if (closePrevious) await repo.update({ id: closePrevious.id }, { validTo: addDays(dto.validFrom, -1), closedById: selfId });
        // La versione di documento ha sempre la stessa data di effetto della versione fonte.
        if (documentVersionId) await em.getRepository(DocumentVersion).update({ id: documentVersionId }, { validFrom: dto.validFrom });
        return saved;
      });
    } catch (e) {
      if (isUniqueViolation(e)) {
        const constraint = (e as { driverError?: { constraint?: string } }).driverError?.constraint;
        if (constraint === 'UQ_document_versions_published') {
          throw new ConflictException(`Il testo collegato ha già un'altra versione pubblicata in vigore dal ${dto.validFrom}`);
        }
        if (constraint === 'UQ_source_versions_document_version') throw new ConflictException('Testo già collegato a un\'altra versione');
        throw new ConflictException('Esiste già una versione con la stessa data di effetto');
      }
      throw e;
    }
  }
}
