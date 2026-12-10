import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Giri dell'assistente (ragionamento, passi, stato) e coda dei messaggi dell'operatore, sul server. */
export class RunsAndQueue1796700000000 implements MigrationInterface {
  name = 'RunsAndQueue1796700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "assistant_runs" (
      "id" uuid NOT NULL,
      "conversazione" uuid NOT NULL,
      "stato" varchar(16) NOT NULL,
      "domanda" text NOT NULL,
      "inizio" timestamptz NOT NULL DEFAULT now(),
      "fine" timestamptz,
      "passi" jsonb NOT NULL DEFAULT '[]',
      "testo" text NOT NULL DEFAULT '',
      "chiamate" jsonb NOT NULL DEFAULT '[]',
      "errore" text,
      "messaggio" uuid,
      CONSTRAINT "PK_assistant_runs" PRIMARY KEY ("id"),
      CONSTRAINT "FK_assistant_runs_conversazione" FOREIGN KEY ("conversazione") REFERENCES "conversations"("id") ON DELETE CASCADE
    )`);
    await queryRunner.query(`CREATE INDEX "IDX_assistant_runs_conversazione" ON "assistant_runs" ("conversazione", "inizio")`);
    await queryRunner.query(`CREATE TABLE "conversation_queue" (
      "id" uuid NOT NULL,
      "conversazione" uuid NOT NULL,
      "testo" text NOT NULL,
      "creato" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "PK_conversation_queue" PRIMARY KEY ("id"),
      CONSTRAINT "FK_conversation_queue_conversazione" FOREIGN KEY ("conversazione") REFERENCES "conversations"("id") ON DELETE CASCADE
    )`);
    await queryRunner.query(`CREATE INDEX "IDX_conversation_queue_conversazione" ON "conversation_queue" ("conversazione", "creato")`);
    await queryRunner.query(`ALTER TABLE "conversation_messages" ADD "giro" uuid`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "conversation_messages" DROP COLUMN "giro"`);
    await queryRunner.query(`DROP TABLE "conversation_queue"`);
    await queryRunner.query(`DROP TABLE "assistant_runs"`);
  }
}
