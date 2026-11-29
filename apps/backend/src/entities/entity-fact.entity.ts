import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/** Dati dell'ente storicizzati (popolazione, dipendenti): per una data vale la riga con `as_of` più recente non successiva. */
@Entity('entity_facts')
export class EntityFact {
  @PrimaryColumn('uuid')
  id!: string;

  @Index('UQ_entity_facts_as_of', { unique: true })
  @Column({ name: 'as_of', type: 'date' })
  asOf!: string;

  @Column({ type: 'integer', nullable: true })
  population!: number | null;

  @Column({ type: 'integer', nullable: true })
  employees!: number | null;

  /** Provenienza del dato: «ISTAT 31/12/2025», «conto annuale 2025». */
  @Column({ type: 'varchar', length: 255, default: '' })
  source!: string;

  @Column({ name: 'created_by', type: 'varchar', length: 100 })
  createdBy!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
