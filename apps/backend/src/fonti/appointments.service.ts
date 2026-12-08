import { itDate } from './checklist.js';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { RUOLI_PER_STRUTTURA, RUOLI_UNICI, type Incarico } from '@attipa/shared-types';
import { Appointment } from '../entities/appointment.entity.js';
import { OrgUnit } from '../entities/org-unit.entity.js';
import type { AppointmentDto, AppointmentsQuery } from './dto/fonti.dto.js';
import { checkRange } from './fonti.service.js';
import { activeAt, addDays } from './resolve.js';

const info = (a: Appointment): Incarico => ({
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
});

/** Ultimo giorno in cui l'incarico vale (scadenza o giorno prima della revoca). */
const lastDay = (a: { validTo: string | null; revokedOn: string | null }): string => {
  const byRevoke = a.revokedOn ? addDays(a.revokedOn, -1) : '9999-12-31';
  const byEnd = a.validTo ?? '9999-12-31';
  return byRevoke < byEnd ? byRevoke : byEnd;
};

/** Incarichi: un solo titolare non interim per struttura (dirigente o responsabile) e per i ruoli unici. */
@Injectable()
export class AppointmentsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async list(q: AppointmentsQuery): Promise<Incarico[]> {
    const rows = await this.ds.getRepository(Appointment).find({
      where: q.ruolo ? { role: q.ruolo } : {},
      order: { role: 'ASC', validFrom: 'DESC' },
    });
    return rows.filter((a) => !q.data || activeAt(a, q.data)).map(info);
  }

  async create(dto: AppointmentDto, user: string): Promise<Incarico> {
    return info(await this.write(null, dto, user));
  }

  async update(id: string, dto: AppointmentDto, user: string): Promise<Incarico> {
    if (!(await this.ds.getRepository(Appointment).existsBy({ id }))) throw new NotFoundException('Incarico non trovato');
    return info(await this.write(id, dto, user));
  }

  private async lock(em: EntityManager, dto: AppointmentDto): Promise<void> {
    if (dto.orgUnitId) {
      const u = await em.getRepository(OrgUnit).findOne({ where: { id: dto.orgUnitId }, lock: { mode: 'pessimistic_write' } });
      if (!u) throw new BadRequestException('Struttura non trovata');
    }
    if (!RUOLI_PER_STRUTTURA.includes(dto.role)) {
      // Ruoli unici nell'ente (con o senza struttura): lock consultivo per ruolo fino a fine transazione.
      await em.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`appointments:${dto.role}`]);
    }
  }

  private async write(id: string | null, dto: AppointmentDto, user: string): Promise<Appointment> {
    checkRange(dto.validFrom, dto.validTo, 'incarico');
    if (dto.revokedOn && dto.revokedOn < dto.validFrom) throw new BadRequestException("La revoca precede l'inizio dell'incarico");
    if (dto.role === 'altro' && !dto.roleLabel) throw new BadRequestException('Indicare il ruolo (roleLabel) per «altro»');
    const perUnit = RUOLI_PER_STRUTTURA.includes(dto.role);
    if (perUnit && !dto.orgUnitId) throw new BadRequestException('Indicare la struttura del dirigente o del responsabile');

    return this.ds.transaction(async (em) => {
      await this.lock(em, dto);
      const repo = em.getRepository(Appointment);
      if (id && !(await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } }))) throw new NotFoundException('Incarico non trovato');
      const unique = perUnit || RUOLI_UNICI.includes(dto.role);
      if (unique && !dto.interim) {
        const candidates = perUnit
          ? await repo.find({ where: RUOLI_PER_STRUTTURA.map((role) => ({ role, orgUnitId: dto.orgUnitId!, interim: false })) })
          : await repo.find({ where: { role: dto.role, interim: false } });
        const me = { validTo: dto.validTo ?? null, revokedOn: dto.revokedOn ?? null };
        const clash = candidates.find((o) => o.id !== id && o.validFrom <= lastDay(me) && dto.validFrom <= lastDay(o));
        if (clash) {
          throw new ConflictException({
            statusCode: 409,
            message: `Si sovrappone all'incarico di ${clash.person} dal ${itDate(clash.validFrom)}: chiuderlo o revocarlo prima, oppure indicare l'interim`,
            conflictId: clash.id,
          });
        }
      }
      const fields = {
        role: dto.role,
        roleLabel: dto.role === 'altro' ? dto.roleLabel! : null,
        person: dto.person,
        orgUnitId: dto.orgUnitId ?? null,
        interim: dto.interim ?? false,
        actType: dto.actType,
        actNumber: dto.actNumber,
        actDate: dto.actDate,
        validFrom: dto.validFrom,
        validTo: dto.validTo ?? null,
        tiedToMandate: dto.tiedToMandate ?? false,
        revokedOn: dto.revokedOn ?? null,
        revokedByAct: dto.revokedByAct ?? null,
        notes: dto.notes ?? '',
      };
      if (id) {
        await repo.update({ id }, { ...fields, updatedBy: user });
        return (await repo.findOneBy({ id }))!;
      }
      const a = Object.assign(new Appointment(), { id: randomUUID(), ...fields, createdBy: user, updatedBy: null });
      await repo.insert(a);
      return (await repo.findOneBy({ id: a.id }))!;
    });
  }
}
