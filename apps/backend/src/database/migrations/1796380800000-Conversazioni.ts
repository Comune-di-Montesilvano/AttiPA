import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Conversazioni salvate dell'assistente (solo del proprietario), con i messaggi e i documenti su cui si lavora
 * (RTF caricati o bozze in Markdown). Le tabelle figlie seguono la conversazione alla cancellazione.
 */
export class Conversazioni1796380800000 implements MigrationInterface {
  name = 'Conversazioni1796380800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "conversations" (
      "id" uuid NOT NULL,
      "proprietario" varchar(100) NOT NULL,
      "titolo" varchar(200) NOT NULL,
      "intervista" jsonb NOT NULL,
      "fissata" boolean NOT NULL DEFAULT false,
      "riassunto" text,
      "riassunto_fino_a" integer NOT NULL DEFAULT 0,
      "in_corso_dal" timestamptz,
      "documenti_creati" smallint NOT NULL DEFAULT 0,
      "creata" timestamptz NOT NULL DEFAULT now(),
      "ultima_attivita" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "PK_conversations" PRIMARY KEY ("id"))`);
    await queryRunner.query(`CREATE INDEX "IDX_conversations_proprietario" ON "conversations" ("proprietario", "ultima_attivita")`);
    await queryRunner.query(`CREATE TABLE "conversation_messages" (
      "id" uuid NOT NULL,
      "conversazione" uuid NOT NULL,
      "ordine" integer NOT NULL,
      "ruolo" varchar(16) NOT NULL,
      "contenuto" text NOT NULL,
      "steps" jsonb,
      "modifiche" jsonb,
      "creato" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "PK_conversation_messages" PRIMARY KEY ("id"))`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_conversation_messages_ordine" ON "conversation_messages" ("conversazione", "ordine")`,
    );
    await queryRunner.query(
      `ALTER TABLE "conversation_messages" ADD CONSTRAINT "FK_conversation_messages_conversazione" FOREIGN KEY ("conversazione") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(`CREATE TABLE "conversation_documents" (
      "id" uuid NOT NULL,
      "conversazione" uuid NOT NULL,
      "numero" smallint NOT NULL,
      "tipo" varchar(32) NOT NULL,
      "tipo_libero" varchar(80),
      "azione" varchar(16) NOT NULL,
      "formato" varchar(8) NOT NULL,
      "nome_file" varchar(200),
      "originale" bytea,
      "corrente" bytea,
      "markdown" text,
      "registro" jsonb NOT NULL DEFAULT '[]',
      "paragrafi" jsonb NOT NULL DEFAULT '[]',
      "revisione_approvata" boolean NOT NULL DEFAULT false,
      "creato" timestamptz NOT NULL DEFAULT now(),
      "aggiornato" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "PK_conversation_documents" PRIMARY KEY ("id"))`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_conversation_documents_numero" ON "conversation_documents" ("conversazione", "numero")`,
    );
    await queryRunner.query(
      `ALTER TABLE "conversation_documents" ADD CONSTRAINT "FK_conversation_documents_conversazione" FOREIGN KEY ("conversazione") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "conversation_documents"`);
    await queryRunner.query(`DROP TABLE "conversation_messages"`);
    await queryRunner.query(`DROP TABLE "conversations"`);
  }
}
