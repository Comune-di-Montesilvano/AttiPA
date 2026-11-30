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
      `UPDATE "source_versions" p SET "closed_by_id" = n."id"
         FROM "source_versions" n JOIN "sources" s ON s."id" = n."source_id"
        WHERE s."validity" = 'continua' AND n."source_id" = p."source_id" AND p."valid_to" = n."valid_from" - 1`,
    );
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_sources_document" ON "sources" ("document_id") WHERE "document_id" IS NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."UQ_sources_document"`);
    await queryRunner.query(`ALTER TABLE "source_versions" DROP CONSTRAINT "FK_source_versions_closed_by"`);
    await queryRunner.query(`ALTER TABLE "source_versions" DROP COLUMN "closed_by_id"`);
  }
}
