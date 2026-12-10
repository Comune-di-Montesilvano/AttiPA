import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { AssistantStep, DocumentChange, LlmCallInfo } from '@attipa/shared-types';
import { Conversation } from './conversation.entity.js';

@Entity('conversation_messages')
@Index('UQ_conversation_messages_ordine', ['conversazione', 'ordine'], { unique: true })
export class ConversationMessageRow {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  conversazione!: string;

  @ManyToOne(() => Conversation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversazione', foreignKeyConstraintName: 'FK_conversation_messages_conversazione' })
  conversation?: Conversation;

  @Column({ type: 'int' })
  ordine!: number;

  @Column({ type: 'varchar', length: 16 })
  ruolo!: 'user' | 'assistant';

  @Column({ type: 'text' })
  contenuto!: string;

  @Column({ type: 'jsonb', nullable: true })
  steps!: AssistantStep[] | null;

  @Column({ type: 'jsonb', nullable: true })
  modifiche!: DocumentChange[] | null;

  /** Chiamate al modello della risposta: token e durata. */
  @Column({ type: 'jsonb', nullable: true })
  uso!: LlmCallInfo[] | null;

  /** Giro che ha prodotto la risposta. */
  @Column({ type: 'uuid', nullable: true })
  giro!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  creato!: Date;
}
