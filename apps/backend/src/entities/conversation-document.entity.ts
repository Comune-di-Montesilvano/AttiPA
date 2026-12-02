import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type { AttivitaAtto, RtfEdit, RtfParagraph, TipoAtto } from '@attipa/shared-types';
import { Conversation } from './conversation.entity.js';

/**
 * Voce del registro delle modifiche. Il documento corrente è l'originale con tutte le voci applicate in ordine:
 * annullare = ricostruire senza l'ultima.
 */
export interface DocumentLogEntry extends RtfEdit {
  /** Testo del paragrafo prima e dopo (mostrati all'operatore). */
  prima: string;
  dopo: string;
  quando: string;
}

/** Documento su cui si lavora in una conversazione: RTF caricato (modello dell'operatore) o bozza Markdown. */
@Entity('conversation_documents')
@Index('UQ_conversation_documents_numero', ['conversazione', 'numero'], { unique: true })
export class ConversationDocument {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  conversazione!: string;

  @ManyToOne(() => Conversation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversazione', foreignKeyConstraintName: 'FK_conversation_documents_conversazione' })
  conversation?: Conversation;

  /** Numero nella conversazione (1, 2, …): mai riusato dopo una rimozione. */
  @Column({ type: 'smallint' })
  numero!: number;

  @Column({ type: 'varchar', length: 32 })
  tipo!: TipoAtto;

  @Column({ name: 'tipo_libero', type: 'varchar', length: 80, nullable: true })
  tipoLibero!: string | null;

  @Column({ type: 'varchar', length: 16 })
  azione!: AttivitaAtto;

  @Column({ type: 'varchar', length: 8 })
  formato!: 'rtf' | 'markdown';

  @Column({ name: 'nome_file', type: 'varchar', length: 200, nullable: true })
  nomeFile!: string | null;

  /** File caricato (RTF, o DOCX convertito) o, per le bozze, il Markdown iniziale in UTF-8. */
  @Column({ type: 'bytea', nullable: true, select: false })
  originale!: Buffer | null;

  @Column({ type: 'bytea', nullable: true, select: false })
  corrente!: Buffer | null;

  @Column({ type: 'text', nullable: true })
  markdown!: string | null;

  @Column({ type: 'jsonb', default: () => `'[]'` })
  registro!: DocumentLogEntry[];

  /** Paragrafi dell'RTF corrente (cache di docgen /rtf/paragrafi). */
  @Column({ type: 'jsonb', default: () => `'[]'` })
  paragrafi!: RtfParagraph[];

  @Column({ name: 'revisione_approvata', type: 'boolean', default: false })
  revisioneApprovata!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  creato!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  aggiornato!: Date;
}
