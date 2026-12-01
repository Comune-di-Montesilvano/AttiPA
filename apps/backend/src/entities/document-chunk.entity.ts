import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { ChunkScope } from '../norme/chunks.js';
import { DocumentVersion } from './document-version.entity.js';

/**
 * Passaggio di una versione pubblicata (un articolo, o un pezzo di un articolo lungo) per la
 * ricerca. Full-text: indice GIN a espressione creato dalla migrazione,
 * `to_tsvector('italian', coalesce("heading", '') || ' ' || "text")`: le query devono usare
 * la stessa espressione (FTS_EXPR in norme/search.ts).
 */
@Entity('document_chunks')
@Index('IDX_document_chunks_fts', { synchronize: false })
@Index('IDX_document_chunks_version_scope', ['versionId', 'scope'])
export class DocumentChunk {
  @PrimaryColumn('uuid')
  id!: string;

  @Index('IDX_document_chunks_version')
  @Column({ name: 'version_id', type: 'uuid' })
  versionId!: string;

  @ManyToOne(() => DocumentVersion, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'version_id', foreignKeyConstraintName: 'FK_document_chunks_version' })
  version?: DocumentVersion;

  @Column({ type: 'int' })
  ordinal!: number;

  /** Percorso dei titoli: «Capo II › Art. 12 – Incentivi». */
  @Column({ type: 'text' })
  heading!: string;

  /** «12», «12-bis», «unico»; null per premesse e testo fuori dagli articoli. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  article!: string | null;

  @Column({ type: 'text' })
  text!: string;

  /** Parte del documento (chunks.ts): la ricerca predefinita guarda solo `corpo`. */
  @Column({ type: 'varchar', length: 16, default: 'corpo' })
  scope!: ChunkScope;

  /** Etichetta dell'allegato («II.14»); null fuori dagli allegati. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  annex!: string | null;

  /** Senza dimensione fissa: si può cambiare modello (ricalcolo di tutti i chunk). */
  @Column({ type: 'vector', nullable: true, select: false })
  embedding!: number[] | string | null;

  @Column({ name: 'embedding_model', type: 'varchar', length: 255, nullable: true })
  embeddingModel!: string | null;
}
