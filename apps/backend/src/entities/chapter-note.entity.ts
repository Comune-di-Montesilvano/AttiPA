import { Check, Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** Indicazione dell'ente su un capitolo Tinn, con validità (una nota nuova chiude la precedente). */
@Entity('chapter_notes')
@Index('IDX_chapter_notes_capitolo', ['tipo', 'capitolo'])
@Check('CHK_chapter_notes_tipo', `"tipo" IN ('S', 'E')`)
export class ChapterNote {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ type: 'char', length: 1 })
  tipo!: 'S' | 'E';

  @Column({ type: 'integer' })
  capitolo!: number;

  /** null = tutti gli articoli. */
  @Column({ type: 'integer', nullable: true })
  articolo!: number | null;

  @Column({ type: 'varchar', length: 1000 })
  testo!: string;

  @Column({ name: 'valid_from', type: 'date' })
  validFrom!: string;

  @Column({ name: 'valid_to', type: 'date', nullable: true })
  validTo!: string | null;

  @Column({ name: 'created_by', type: 'varchar', length: 100 })
  createdBy!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_by', type: 'varchar', length: 100, nullable: true })
  updatedBy!: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
