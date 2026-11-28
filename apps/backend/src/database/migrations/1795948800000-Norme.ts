import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Leggi e regolamenti: documenti, versioni con data di vigenza, chunk con full-text e embedding. */
export class Norme1795948800000 implements MigrationInterface {
  name = 'Norme1795948800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "documents" ("id" uuid NOT NULL, "kind" character varying(16) NOT NULL, "title" character varying(500) NOT NULL, "reference" character varying(255) NOT NULL DEFAULT '', "source" character varying(16) NOT NULL, "normattiva_urn" character varying(255), "owner" character varying(100), "created_by" character varying(100) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "archived_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_ac51aa5181ee2036f5ca482857c" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_documents_normattiva_urn" ON "documents" ("normattiva_urn")`);
    await queryRunner.query(
      `CREATE TABLE "document_versions" ("id" uuid NOT NULL, "document_id" uuid NOT NULL, "valid_from" date, "status" character varying(16) NOT NULL, "markdown" text NOT NULL, "source_hash" character(64) NOT NULL, "source_meta" jsonb NOT NULL DEFAULT '{}', "original" bytea, "original_name" character varying(255), "original_type" character varying(16), "warnings" jsonb NOT NULL DEFAULT '[]', "created_by" character varying(100) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "published_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_baf26dab035c6d6fc433f9dc6a2" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_document_versions_document" ON "document_versions" ("document_id")`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_document_versions_published" ON "document_versions" ("document_id", "valid_from") WHERE "status" = 'published'`,
    );
    await queryRunner.query(
      `CREATE TABLE "document_chunks" ("id" uuid NOT NULL, "version_id" uuid NOT NULL, "ordinal" integer NOT NULL, "heading" text NOT NULL, "article" character varying(32), "text" text NOT NULL, "embedding" vector, "embedding_model" character varying(255), CONSTRAINT "PK_7f9060084e9b872dbb567193978" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_document_chunks_version" ON "document_chunks" ("version_id")`);
    // Full-text italiano a espressione (entità: @Index synchronize: false; query: FTS_EXPR).
    await queryRunner.query(
      `CREATE INDEX "IDX_document_chunks_fts" ON "document_chunks" USING GIN (to_tsvector('italian', coalesce("heading", '') || ' ' || "text"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "document_versions" ADD CONSTRAINT "FK_document_versions_document" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "document_chunks" ADD CONSTRAINT "FK_document_chunks_version" FOREIGN KEY ("version_id") REFERENCES "document_versions"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "document_chunks"`);
    await queryRunner.query(`DROP TABLE "document_versions"`);
    await queryRunner.query(`DROP TABLE "documents"`);
  }
}
