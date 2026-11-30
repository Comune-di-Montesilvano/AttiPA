import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type { FonteArea, FonteValidita } from '@attipa/shared-types';
import { Document } from './document.entity.js';

/** Fonte dell'ente: voce del catalogo (`catalog_key`) o fonte propria. Gli estremi stanno nelle versioni. */
@Entity('sources')
export class Source {
  @PrimaryColumn('uuid')
  id!: string;

  @Index('UQ_sources_catalog_key', { unique: true, where: '"catalog_key" IS NOT NULL' })
  @Column({ name: 'catalog_key', type: 'varchar', length: 64, nullable: true })
  catalogKey!: string | null;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'varchar', length: 32 })
  area!: FonteArea;

  @Column({ type: 'varchar', length: 16 })
  validity!: FonteValidita;

  @Column({ name: 'text_required', type: 'boolean', default: false })
  textRequired!: boolean;

  @Column({ name: 'not_applicable_reason', type: 'varchar', length: 500, nullable: true })
  notApplicableReason!: string | null;

  @Column({ name: 'at_url', type: 'varchar', length: 1000, nullable: true })
  atUrl!: string | null;

  /** Documento del modulo norme con il testo (fonti con testo richiesto). */
  /** Un documento del modulo norme è il testo di una sola fonte. */
  @Index('UQ_sources_document', { unique: true, where: '"document_id" IS NOT NULL' })
  @Column({ name: 'document_id', type: 'uuid', nullable: true })
  documentId!: string | null;

  @ManyToOne(() => Document, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'document_id', foreignKeyConstraintName: 'FK_sources_document' })
  document?: Document | null;

  @Column({ name: 'created_by', type: 'varchar', length: 100 })
  createdBy!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_by', type: 'varchar', length: 100, nullable: true })
  updatedBy!: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
