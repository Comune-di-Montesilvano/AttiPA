import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Note dell'ente sui capitoli Tinn, storicizzate. */
export class ChapterNotes1796872800000 implements MigrationInterface {
  name = 'ChapterNotes1796872800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "chapter_notes" ("id" uuid NOT NULL, "tipo" character(1) NOT NULL, "capitolo" integer NOT NULL, "articolo" integer, "testo" character varying(1000) NOT NULL, "valid_from" date NOT NULL, "valid_to" date, "created_by" character varying(100) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_by" character varying(100), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_chapter_notes" PRIMARY KEY ("id"), CONSTRAINT "CHK_chapter_notes_tipo" CHECK ("tipo" IN ('S', 'E')))`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_chapter_notes_capitolo" ON "chapter_notes" ("tipo", "capitolo")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "chapter_notes"`);
  }
}
