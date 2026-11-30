import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { DocumentVersion } from './document-version.entity.js';
import { Source } from './source.entity.js';

/** Versione di una fonte: estremi dell'atto e validità. */
@Entity('source_versions')
@Index('UQ_source_versions_from', ['sourceId', 'validFrom', 'number'], { unique: true })
export class SourceVersion {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ name: 'source_id', type: 'uuid' })
  sourceId!: string;

  @ManyToOne(() => Source, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'source_id', foreignKeyConstraintName: 'FK_source_versions_source' })
  source?: Source;

  /** `periodo`: primo e ultimo anno; `atto_annuale` e `atto`: esercizio in `period_from`. */
  @Column({ name: 'period_from', type: 'integer', nullable: true })
  periodFrom!: number | null;

  @Column({ name: 'period_to', type: 'integer', nullable: true })
  periodTo!: number | null;

  /** Atto: «deliberazione del Consiglio comunale», «decreto del Sindaco». */
  @Column({ type: 'varchar', length: 255 })
  organ!: string;

  @Column({ type: 'varchar', length: 32 })
  number!: string;

  /** Registro: generale o di settore (`register_unit`). */
  @Column({ type: 'varchar', length: 16, default: 'generale' })
  register!: 'generale' | 'settore';

  @Column({ name: 'register_unit', type: 'varchar', length: 64, nullable: true })
  registerUnit!: string | null;

  @Column({ name: 'act_date', type: 'date' })
  actDate!: string;

  @Column({ name: 'executive_date', type: 'date', nullable: true })
  executiveDate!: string | null;

  @Column({ name: 'valid_from', type: 'date' })
  validFrom!: string;

  @Column({ name: 'valid_to', type: 'date', nullable: true })
  validTo!: string | null;

  @Column({ type: 'varchar', length: 1000, default: '' })
  subject!: string;

  @Column({ name: 'at_url', type: 'varchar', length: 1000, nullable: true })
  atUrl!: string | null;

  /** Una versione di documento è il testo di una sola versione fonte. */
  @Index('UQ_source_versions_document_version', { unique: true, where: '"document_version_id" IS NOT NULL' })
  @Column({ name: 'document_version_id', type: 'uuid', nullable: true })
  documentVersionId!: string | null;

  @ManyToOne(() => DocumentVersion, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'document_version_id', foreignKeyConstraintName: 'FK_source_versions_document_version' })
  documentVersion?: DocumentVersion | null;

  /** Versione aggiornata da questa (nota di aggiornamento DUP, modifica del PIAO). */
  @Column({ name: 'replaces_id', type: 'uuid', nullable: true })
  replacesId!: string | null;

  @ManyToOne(() => SourceVersion, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'replaces_id', foreignKeyConstraintName: 'FK_source_versions_replaces' })
  replaces?: SourceVersion | null;

  /** Versione che ha chiuso automaticamente questa (fonti `continua`): cancellandola, questa torna aperta. */
  @Column({ name: 'closed_by_id', type: 'uuid', nullable: true })
  closedById!: string | null;

  @ManyToOne(() => SourceVersion, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'closed_by_id', foreignKeyConstraintName: 'FK_source_versions_closed_by' })
  closedBy?: SourceVersion | null;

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
