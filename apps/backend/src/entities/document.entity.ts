import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';
import type { DocumentKind, DocumentSource } from '@attipa/shared-types';

/** Legge, regolamento (e in seguito modello o atto tipo): il testo sta nelle versioni. */
@Entity('documents')
export class Document {
  /** randomUUID() dell'app. */
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 16 })
  kind!: DocumentKind;

  @Column({ type: 'varchar', length: 500 })
  title!: string;

  /** Estremi: «D.Lgs. 31/03/2023, n. 36», «DGC n. 291 del 07/11/2025». */
  @Column({ type: 'varchar', length: 255, default: '' })
  reference!: string;

  @Column({ type: 'varchar', length: 16 })
  source!: DocumentSource;

  @Index('UQ_documents_normattiva_urn', { unique: true })
  @Column({ name: 'normattiva_urn', type: 'varchar', length: 255, nullable: true })
  normattivaUrn!: string | null;

  /** Utente proprietario (atti tipo); null = documento dell'ente. Username, senza FK: utenti AD. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  owner!: string | null;

  @Column({ name: 'created_by', type: 'varchar', length: 100 })
  createdBy!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true })
  archivedAt!: Date | null;

  /** Leggi Normattiva: chi l'ha fatta scaricare (catalogo, assistente, admin). */
  @Column({ type: 'varchar', length: 16, nullable: true })
  origine!: 'catalogo' | 'assistente' | 'admin' | null;

  /** Data in cui la legge risulta abrogata su Normattiva: esclusa da ricerca e articoli. */
  @Column({ name: 'abrogata_dal', type: 'date', nullable: true })
  abrogataDal!: string | null;
}
