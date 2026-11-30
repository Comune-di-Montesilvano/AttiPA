import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Fonti: chiusura automatica tracciata (closed_by_id) e un documento per fonte. */
export class FontiMinori1796121600000 implements MigrationInterface {
  name = 'FontiMinori1796121600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "source_versions" ADD "closed_by_id" uuid`);
    await queryRunner.query(
      `ALTER TABLE "source_versions" ADD CONSTRAINT "FK_source_versions_closed_by" FOREIGN KEY ("closed_by_id") REFERENCES "source_versions"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    // Versioni gia chiuse dalla successiva contigua (regola usata finora per riaprirle).
    await queryRunner.query(
      `UPDATE "source_versions" p SET "closed_by_id" = c."next_id"
         FROM (SELECT DISTINCT ON (p2."id") p2."id", n."id" AS "next_id"
                 FROM "source_versions" p2
                 JOIN "source_versions" n ON n."source_id" = p2."source_id" AND p2."valid_to" = n."valid_from" - 1
                 JOIN "sources" s ON s."id" = n."source_id" AND s."validity" = 'continua'
                ORDER BY p2."id", n."created_at", n."id") c
        WHERE p."id" = c."id"`,
    );
    // Documento collegato a più fonti (prima non vietato): resta solo sulla fonte creata per prima.
    await queryRunner.query(
      `UPDATE "sources" s SET "document_id" = NULL
        WHERE s."document_id" IS NOT NULL AND EXISTS (
          SELECT 1 FROM "sources" o WHERE o."document_id" = s."document_id" AND (o."created_at", o."id") < (s."created_at", s."id"))`,
    );
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_sources_document" ON "sources" ("document_id") WHERE "document_id" IS NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."UQ_sources_document"`);
    await queryRunner.query(`ALTER TABLE "source_versions" DROP CONSTRAINT "FK_source_versions_closed_by"`);
    await queryRunner.query(`ALTER TABLE "source_versions" DROP COLUMN "closed_by_id"`);
  }
}
