import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { AssistantRun, RunCall, RunStato } from '@attipa/shared-types';
import { Conversation } from './conversation.entity.js';

/** Un giro dell'assistente: domanda, chiamate al modello con il ragionamento, passi, testo, esito. */
@Entity('assistant_runs')
@Index('IDX_assistant_runs_conversazione', ['conversazione', 'inizio'])
export class AssistantRunRow {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  conversazione!: string;

  @ManyToOne(() => Conversation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversazione', foreignKeyConstraintName: 'FK_assistant_runs_conversazione' })
  conversation?: Conversation;

  @Column({ type: 'varchar', length: 16 })
  stato!: RunStato;

  @Column({ type: 'text' })
  domanda!: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  inizio!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  fine!: Date | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  passi!: AssistantRun['passi'];

  @Column({ type: 'text', default: '' })
  testo!: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  chiamate!: RunCall[];

  @Column({ type: 'text', nullable: true })
  errore!: string | null;

  @Column({ type: 'uuid', nullable: true })
  messaggio!: string | null;
}
