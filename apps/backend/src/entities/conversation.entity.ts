import { Check, Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';
import type { Intervista, TipoConversazione } from '@attipa/shared-types';

/** Conversazione salvata dell'assistente: la vede solo il proprietario. */
@Entity('conversations')
@Check('CHK_conversations_tipo', `"tipo" IN ('chat', 'atto')`)
@Index('IDX_conversations_proprietario', ['proprietario', 'ultimaAttivita'])
export class Conversation {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 100 })
  proprietario!: string;

  @Column({ type: 'varchar', length: 200 })
  titolo!: string;

  @Column({ type: 'varchar', length: 10, default: 'atto' })
  tipo!: TipoConversazione;

  /** Risposte dell'intervista; null per le chat. */
  @Column({ type: 'jsonb', nullable: true })
  intervista!: Intervista | null;

  /** Fissata: esclusa dalla cancellazione automatica. */
  @Column({ type: 'boolean', default: false })
  fissata!: boolean;

  /** Riassunto dei messaggi più vecchi che non entrano più nel contesto del modello. */
  @Column({ type: 'text', nullable: true })
  riassunto!: string | null;

  /** `ordine` dell'ultimo messaggio compreso nel riassunto (0 = nessuno). */
  @Column({ name: 'riassunto_fino_a', type: 'int', default: 0 })
  riassuntoFinoA!: number;

  /** Lucchetto di un invio in corso: un solo messaggio alla volta per conversazione. */
  @Column({ name: 'in_corso_dal', type: 'timestamptz', nullable: true })
  inCorsoDal!: Date | null;

  /** Documenti aggiunti finora: il numero del prossimo, mai riusato dopo una rimozione. */
  @Column({ name: 'documenti_creati', type: 'smallint', default: 0 })
  documentiCreati!: number;

  @CreateDateColumn({ type: 'timestamptz' })
  creata!: Date;

  @Column({ name: 'ultima_attivita', type: 'timestamptz', default: () => 'now()' })
  ultimaAttivita!: Date;

  /** Messaggio in scrittura, non ancora inviato. */
  @Column({ type: 'text', default: '' })
  bozza!: string;
}
