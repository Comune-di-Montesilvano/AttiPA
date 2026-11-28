import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Document } from './document.entity.js';

export type VersionStatus = 'draft' | 'published';

/**
 * Testo di un documento vigente da `valid_from`. Le leggi arrivano pubblicate; i regolamenti
 * nascono bozza e un admin li pubblica dopo aver visto il Markdown.
 */
@Entity('document_versions')
// Una sola versione pubblicata per data di vigenza.
@Index('UQ_document_versions_published', ['documentId', 'validFrom'], { unique: true, where: `"status" = 'published'` })
export class DocumentVersion {
  @PrimaryColumn('uuid')
  id!: string;

  @Index('IDX_document_versions_document')
  @Column({ name: 'document_id', type: 'uuid' })
  documentId!: string;

  @ManyToOne(() => Document, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'document_id', foreignKeyConstraintName: 'FK_document_versions_document' })
  document?: Document;

  /** AAAA-MM-GG; null solo nelle bozze non ancora datate. */
  @Column({ name: 'valid_from', type: 'date', nullable: true })
  validFrom!: string | null;

  @Column({ type: 'varchar', length: 16 })
  status!: VersionStatus;

  @Column({ type: 'text' })
  markdown!: string;

  /** sha256 del file caricato o del Markdown di Normattiva. */
  @Column({ name: 'source_hash', type: 'char', length: 64 })
  sourceHash!: string;

  /** Normattiva: dataGU, codiceRedaz, dataVigenza, url. */
  @Column({ name: 'source_meta', type: 'jsonb', default: () => `'{}'` })
  sourceMeta!: Record<string, string | null>;

  /** File originale (solo upload), per poterlo riconvertire. */
  @Column({ type: 'bytea', nullable: true, select: false })
  original!: Buffer | null;

  @Column({ name: 'original_name', type: 'varchar', length: 255, nullable: true })
  originalName!: string | null;

  @Column({ name: 'original_type', type: 'varchar', length: 16, nullable: true })
  originalType!: string | null;

  /** Avvisi della conversione (docgen), mostrati nella revisione. */
  @Column({ type: 'jsonb', default: () => `'[]'` })
  warnings!: string[];

  @Column({ name: 'created_by', type: 'varchar', length: 100 })
  createdBy!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt!: Date | null;
}
