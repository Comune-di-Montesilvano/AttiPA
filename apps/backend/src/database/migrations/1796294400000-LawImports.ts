import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Coda unica verso Normattiva (`law_imports`) e, sui documenti, origine della legge e data in cui risulta
 * abrogata. Le leggi Normattiva già presenti risultano aggiunte dall'admin.
 */
export class LawImports1796294400000 implements MigrationInterface {
  name = 'LawImports1796294400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "law_imports" (
      "id" uuid NOT NULL,
      "azione" varchar(16) NOT NULL,
      "chiave" varchar(255) NOT NULL,
      "richiesta" jsonb,
      "origine" varchar(16) NOT NULL,
      "priorita" smallint NOT NULL,
      "stato" varchar(16) NOT NULL DEFAULT 'in_coda',
      "tentativi" smallint NOT NULL DEFAULT 0,
      "ultimo_errore" text,
      "esito" jsonb,
      "richiesto_da" varchar(100),
      "creato" timestamptz NOT NULL DEFAULT now(),
      "iniziato" timestamptz,
      "finito" timestamptz,
      CONSTRAINT "PK_law_imports" PRIMARY KEY ("id"))`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_law_imports_attivo" ON "law_imports" ("azione", "chiave") WHERE "stato" IN ('in_coda','in_corso')`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_law_imports_coda" ON "law_imports" ("stato", "priorita", "creato")`);
    await queryRunner.query(`ALTER TABLE "documents" ADD "origine" varchar(16)`);
    await queryRunner.query(`ALTER TABLE "documents" ADD "abrogata_dal" date`);
    await queryRunner.query(`UPDATE "documents" SET "origine" = 'admin' WHERE "source" = 'normattiva'`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "documents" DROP COLUMN "abrogata_dal"`);
    await queryRunner.query(`ALTER TABLE "documents" DROP COLUMN "origine"`);
    await queryRunner.query(`DROP TABLE "law_imports"`);
  }
}
