import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Parte del documento di ogni passaggio (corpo, allegato, transitorie, abrogato) ed etichetta
 * dell'allegato. I passaggi esistenti partono da `corpo`: li riclassifica NormeService.reclassify
 * all'avvio (chiave `norme.chunker` in app_settings).
 */
export class ChunkScope1796208000000 implements MigrationInterface {
  name = 'ChunkScope1796208000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "document_chunks" ADD "scope" character varying(16) NOT NULL DEFAULT 'corpo'`);
    await queryRunner.query(`ALTER TABLE "document_chunks" ADD "annex" character varying(32)`);
    await queryRunner.query(`CREATE INDEX "IDX_document_chunks_version_scope" ON "document_chunks" ("version_id", "scope")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_document_chunks_version_scope"`);
    await queryRunner.query(`ALTER TABLE "document_chunks" DROP COLUMN "annex"`);
    await queryRunner.query(`ALTER TABLE "document_chunks" DROP COLUMN "scope"`);
  }
}
