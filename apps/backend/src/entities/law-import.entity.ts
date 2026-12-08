import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

export type LawJobAction = 'scarica' | 'stato' | 'risolvi' | 'aggiornati';
export type LawJobOrigin = 'assistente' | 'admin' | 'aggiornamento' | 'catalogo';
export type LawJobState = 'in_coda' | 'in_corso' | 'fatto' | 'errore';

/** Lavoro della coda verso Normattiva: ogni chiamata al gateway passa di qui. */
@Entity('law_imports')
@Index('UQ_law_imports_attivo', ['azione', 'chiave'], { unique: true, where: `"stato" IN ('in_coda','in_corso')` })
@Index('IDX_law_imports_coda', ['stato', 'priorita', 'creato'])
export class LawImport {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 16 })
  azione!: LawJobAction;

  /** URN, estremi normalizzati o intervallo di date: un solo lavoro attivo per (azione, chiave). */
  @Column({ type: 'varchar', length: 255 })
  chiave!: string;

  @Column({ type: 'jsonb', nullable: true })
  richiesta!: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 16 })
  origine!: LawJobOrigin;

  @Column({ type: 'smallint' })
  priorita!: number;

  @Column({ type: 'varchar', length: 16, default: 'in_coda' })
  stato!: LawJobState;

  @Column({ type: 'smallint', default: 0 })
  tentativi!: number;

  @Column({ name: 'ultimo_errore', type: 'text', nullable: true })
  ultimoErrore!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  esito!: Record<string, unknown> | null;

  @Column({ name: 'richiesto_da', type: 'varchar', length: 100, nullable: true })
  richiestoDa!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  creato!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  iniziato!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  finito!: Date | null;

  /** Presa in corso: cambia a ogni presa; solo chi la detiene scrive l'esito. */
  @Column({ type: 'uuid', nullable: true })
  esecutore!: string | null;
}
