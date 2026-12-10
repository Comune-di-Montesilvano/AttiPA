import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Conversation } from './conversation.entity.js';

/** Messaggio dell'operatore in attesa che il modello sia libero. */
@Entity('conversation_queue')
@Index('IDX_conversation_queue_conversazione', ['conversazione', 'creato'])
export class ConversationQueueRow {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  conversazione!: string;

  @ManyToOne(() => Conversation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversazione', foreignKeyConstraintName: 'FK_conversation_queue_conversazione' })
  conversation?: Conversation;

  @Column({ type: 'text' })
  testo!: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  creato!: Date;
}
