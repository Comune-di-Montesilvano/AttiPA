import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type { AppointmentRole } from '@attipa/shared-types';
import { OrgUnit } from './org-unit.entity.js';

/** Incarico di una persona in un ruolo (dirigente, EQ, RPCT…), con l'atto di conferimento e la durata. */
@Entity('appointments')
export class Appointment {
  @PrimaryColumn('uuid')
  id!: string;

  @Index('IDX_appointments_role')
  @Column({ type: 'varchar', length: 32 })
  role!: AppointmentRole;

  /** Etichetta per il ruolo `altro`. */
  @Column({ name: 'role_label', type: 'varchar', length: 255, nullable: true })
  roleLabel!: string | null;

  @Column({ type: 'varchar', length: 255 })
  person!: string;

  @Column({ name: 'org_unit_id', type: 'uuid', nullable: true })
  orgUnitId!: string | null;

  @ManyToOne(() => OrgUnit, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'org_unit_id', foreignKeyConstraintName: 'FK_appointments_org_unit' })
  orgUnit?: OrgUnit | null;

  @Column({ type: 'boolean', default: false })
  interim!: boolean;

  /** «decreto del Sindaco», «determinazione dirigenziale». */
  @Column({ name: 'act_type', type: 'varchar', length: 255 })
  actType!: string;

  @Column({ name: 'act_number', type: 'varchar', length: 32 })
  actNumber!: string;

  @Column({ name: 'act_date', type: 'date' })
  actDate!: string;

  @Column({ name: 'valid_from', type: 'date' })
  validFrom!: string;

  @Column({ name: 'valid_to', type: 'date', nullable: true })
  validTo!: string | null;

  /** Cessa con il mandato degli organi (segretario, incarichi art. 110). */
  @Column({ name: 'tied_to_mandate', type: 'boolean', default: false })
  tiedToMandate!: boolean;

  /** Primo giorno in cui l'incarico non vale più. */
  @Column({ name: 'revoked_on', type: 'date', nullable: true })
  revokedOn!: string | null;

  @Column({ name: 'revoked_by_act', type: 'varchar', length: 255, nullable: true })
  revokedByAct!: string | null;

  @Column({ type: 'text', default: '' })
  notes!: string;

  @Column({ name: 'created_by', type: 'varchar', length: 100 })
  createdBy!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_by', type: 'varchar', length: 100, nullable: true })
  updatedBy!: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
