import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, LessThanOrEqual, QueryFailedError } from 'typeorm';
import type { CatalogoItem, ChecklistResponse, EnteResponse, EnteSettings, EntityFactInfo, FonteArea, OrgUnitInfo, VigentiResponse } from '@attipa/shared-types';
import { AppSetting } from '../entities/app-setting.entity.js';
import { Appointment } from '../entities/appointment.entity.js';
import { SourceVersion } from '../entities/source-version.entity.js';
import { Source } from '../entities/source.entity.js';
import { EntityFact } from '../entities/entity-fact.entity.js';
import { OrgUnit } from '../entities/org-unit.entity.js';
import { CATALOG } from './catalog.js';
import { buildChecklist, buildVigenti, type ChecklistInput } from './checklist.js';
import type { EntityFactDto, EnteDto, OrgUnitDto } from './dto/fonti.dto.js';
import { livelloPer, todayRome, type EnteFactsLike } from './resolve.js';

export const ENTE_KEY = 'ente';

export const isUniqueViolation = (e: unknown): boolean =>
  e instanceof QueryFailedError && (e.driverError as { code?: string } | undefined)?.code === '23505';
/** 23503 foreign_key_violation, 23001 restrict_violation (FK con ON DELETE RESTRICT). */
export const isFkViolation = (e: unknown): boolean =>
  e instanceof QueryFailedError && ['23503', '23001'].includes((e.driverError as { code?: string } | undefined)?.code ?? '');

/** `validTo` nullo o non precedente a `validFrom`. */
export function checkRange(from: string, to: string | null | undefined, label = 'validità'): void {
  if (to && to < from) throw new BadRequestException(`${label}: la data finale precede quella iniziale`);
}

const factInfo = (f: EntityFact): EntityFactInfo => ({ id: f.id, asOf: f.asOf, population: f.population, employees: f.employees, source: f.source });
export const unitInfo = (u: OrgUnit): OrgUnitInfo => ({ id: u.id, code: u.code, name: u.name, validFrom: u.validFrom, validTo: u.validTo });

/** Ente, dati storicizzati, strutture e catalogo con i livelli per l'ente. */
@Injectable()
export class FontiService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async ente(): Promise<EnteSettings | null> {
    const row = await this.ds.getRepository(AppSetting).findOneBy({ key: ENTE_KEY });
    return (row?.value as EnteSettings | undefined) ?? null;
  }

  async enteResponse(): Promise<EnteResponse> {
    const ente = await this.ente();
    const dati = await this.ds.getRepository(EntityFact).find({ order: { asOf: 'DESC' } });
    return { configurato: ente !== null, ente, dati: dati.map(factInfo) };
  }

  async setEnte(dto: EnteDto, user: string): Promise<EnteSettings> {
    const value: EnteSettings = { tipo: dto.tipo, nome: dto.nome, atUrl: dto.atUrl ?? null, fineMandato: dto.fineMandato ?? null, atRami: dto.atRami ?? {} };
    await this.ds.getRepository(AppSetting).save({ key: ENTE_KEY, value, updatedBy: user });
    return value;
  }

  async addFact(dto: EntityFactDto, user: string): Promise<EntityFactInfo> {
    const f = Object.assign(new EntityFact(), {
      id: randomUUID(),
      asOf: dto.asOf,
      population: dto.population ?? null,
      employees: dto.employees ?? null,
      source: dto.source ?? '',
      createdBy: user,
    });
    try {
      await this.ds.getRepository(EntityFact).insert(f);
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(`Dati dell'ente già presenti al ${dto.asOf}`);
      throw e;
    }
    return factInfo(f);
  }

  async deleteFact(id: string): Promise<void> {
    const r = await this.ds.getRepository(EntityFact).delete({ id });
    if (!r.affected) throw new NotFoundException('Dato non trovato');
  }

  /** Ultimo valore noto alla data per ciascun campo (popolazione e dipendenti possono avere date diverse). */
  async factsAt(d: string): Promise<EnteFactsLike> {
    const rows = await this.ds.getRepository(EntityFact).find({ where: { asOf: LessThanOrEqual(d) }, order: { asOf: 'DESC' } });
    return {
      popolazione: rows.find((r) => r.population !== null)?.population ?? null,
      dipendenti: rows.find((r) => r.employees !== null)?.employees ?? null,
    };
  }

  async catalogo(date?: string): Promise<CatalogoItem[]> {
    const d = date ?? todayRome();
    const ente = await this.ente();
    if (!ente) return CATALOG.map((e) => ({ ...e, livello: null }));
    const facts = await this.factsAt(d);
    return CATALOG.map((e) => {
      const { livello, variante, avviso } = livelloPer(e, ente.tipo, facts);
      return { ...e, livello, ...(variante ? { varianteApplicata: variante } : {}), ...(avviso ? { avviso } : {}) };
    });
  }

  // ------------------------------------------------------------ strutture

  async units(): Promise<OrgUnitInfo[]> {
    return (await this.ds.getRepository(OrgUnit).find({ order: { code: 'ASC', validFrom: 'ASC' } })).map(unitInfo);
  }

  async createUnit(dto: OrgUnitDto, user: string): Promise<OrgUnitInfo> {
    checkRange(dto.validFrom, dto.validTo);
    const u = Object.assign(new OrgUnit(), { id: randomUUID(), code: dto.code, name: dto.name, validFrom: dto.validFrom, validTo: dto.validTo ?? null, createdBy: user, updatedBy: null });
    await this.ds.getRepository(OrgUnit).insert(u);
    return unitInfo(u);
  }

  async updateUnit(id: string, dto: OrgUnitDto, user: string): Promise<OrgUnitInfo> {
    checkRange(dto.validFrom, dto.validTo);
    const repo = this.ds.getRepository(OrgUnit);
    const u = await repo.findOneBy({ id });
    if (!u) throw new NotFoundException('Struttura non trovata');
    Object.assign(u, { code: dto.code, name: dto.name, validFrom: dto.validFrom, validTo: dto.validTo ?? null, updatedBy: user });
    await repo.save(u);
    return unitInfo(u);
  }

  async deleteUnit(id: string): Promise<void> {
    try {
      const r = await this.ds.getRepository(OrgUnit).delete({ id });
      if (!r.affected) throw new NotFoundException('Struttura non trovata');
    } catch (e) {
      if (isFkViolation(e)) throw new ConflictException('Struttura con incarichi: chiuderla con una data di fine invece di cancellarla');
      throw e;
    }
  }

  // ------------------------------------------------------------ checklist e vigenti

  private async checklistInput(d: string): Promise<ChecklistInput> {
    const [ente, facts, sources, versions, appointments, units] = await Promise.all([
      this.ente(),
      this.factsAt(d),
      this.ds.getRepository(Source).find(),
      this.ds.getRepository(SourceVersion).find(),
      this.ds.getRepository(Appointment).find({ order: { role: 'ASC', validFrom: 'ASC' } }),
      this.units(),
    ]);
    const linked = versions.map((v) => v.documentVersionId).filter((x): x is string => !!x);
    const published = linked.length
      ? ((await this.ds.query(`SELECT id FROM document_versions WHERE status = 'published' AND id = ANY($1::uuid[])`, [linked])) as { id: string }[])
      : [];
    // Regolamenti e piani pubblicati che nessuna fonte collega.
    const unlinked = (await this.ds.query(
      `SELECT d.id, d.title FROM documents d
        WHERE d.kind IN ('regolamento', 'piano') AND d.archived_at IS NULL AND d.owner IS NULL
          AND EXISTS (SELECT 1 FROM document_versions v WHERE v.document_id = d.id AND v.status = 'published')
          AND NOT EXISTS (SELECT 1 FROM sources s WHERE s.document_id = d.id)
        ORDER BY d.title`,
    )) as { id: string; title: string }[];
    return {
      ente,
      facts,
      sources,
      versions,
      appointments: appointments.map((a) => ({
        id: a.id,
        role: a.role,
        roleLabel: a.roleLabel,
        person: a.person,
        orgUnitId: a.orgUnitId,
        interim: a.interim,
        actType: a.actType,
        actNumber: a.actNumber,
        actDate: a.actDate,
        validFrom: a.validFrom,
        validTo: a.validTo,
        tiedToMandate: a.tiedToMandate,
        revokedOn: a.revokedOn,
        revokedByAct: a.revokedByAct,
        notes: a.notes,
      })),
      units,
      documentsPublished: new Set(published.map((r) => r.id)),
      publishedUnlinked: unlinked,
    };
  }

  async checklist(date?: string): Promise<ChecklistResponse> {
    const d = date ?? todayRome();
    const input = await this.checklistInput(d);
    return { data: d, ente: input.ente, ...buildChecklist(input, d) };
  }

  /** Vigenti e checklist da un solo caricamento dei dati (strumento fonti_vigenti): sempre coerenti tra loro. */
  async perModello(date?: string, area?: FonteArea): Promise<{ vigenti: VigentiResponse; checklist: ChecklistResponse }> {
    const d = date ?? todayRome();
    const input = await this.checklistInput(d);
    const checklist = { data: d, ente: input.ente, ...buildChecklist(input, d) };
    return { vigenti: { data: d, ...buildVigenti(input, d, area) }, checklist };
  }

  async vigenti(date?: string, area?: FonteArea): Promise<VigentiResponse> {
    const d = date ?? todayRome();
    return { data: d, ...buildVigenti(await this.checklistInput(d), d, area) };
  }
}
