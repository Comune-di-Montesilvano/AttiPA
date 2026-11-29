import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Fonti dell'ente: dati storicizzati, strutture, fonti con versioni, incarichi. */
export class Fonti1796035200000 implements MigrationInterface {
  name = 'Fonti1796035200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "entity_facts" ("id" uuid NOT NULL, "as_of" date NOT NULL, "population" integer, "employees" integer, "source" character varying(255) NOT NULL DEFAULT '', "created_by" character varying(100) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_64daa796302d144e1d1a93b720f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "org_units" ("id" uuid NOT NULL, "code" character varying(32) NOT NULL, "name" character varying(255) NOT NULL, "valid_from" date NOT NULL, "valid_to" date, "created_by" character varying(100) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_by" character varying(100), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_b4a19b7f3756560cd75643be5a7" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "sources" ("id" uuid NOT NULL, "catalog_key" character varying(64), "name" character varying(255) NOT NULL, "area" character varying(32) NOT NULL, "validity" character varying(16) NOT NULL, "text_required" boolean NOT NULL DEFAULT false, "not_applicable_reason" character varying(500), "at_url" character varying(1000), "document_id" uuid, "created_by" character varying(100) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_by" character varying(100), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_85523beafe5a2a6b90b02096443" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "source_versions" ("id" uuid NOT NULL, "source_id" uuid NOT NULL, "period_from" integer, "period_to" integer, "organ" character varying(255) NOT NULL, "number" character varying(32) NOT NULL, "register" character varying(16) NOT NULL DEFAULT 'generale', "register_unit" character varying(64), "act_date" date NOT NULL, "executive_date" date, "valid_from" date NOT NULL, "valid_to" date, "subject" character varying(1000) NOT NULL DEFAULT '', "at_url" character varying(1000), "document_version_id" uuid, "replaces_id" uuid, "notes" text NOT NULL DEFAULT '', "created_by" character varying(100) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_by" character varying(100), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_6909c0910bb91385f938c829c54" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "appointments" ("id" uuid NOT NULL, "role" character varying(32) NOT NULL, "role_label" character varying(255), "person" character varying(255) NOT NULL, "org_unit_id" uuid, "interim" boolean NOT NULL DEFAULT false, "act_type" character varying(255) NOT NULL, "act_number" character varying(32) NOT NULL, "act_date" date NOT NULL, "valid_from" date NOT NULL, "valid_to" date, "tied_to_mandate" boolean NOT NULL DEFAULT false, "revoked_on" date, "revoked_by_act" character varying(255), "notes" text NOT NULL DEFAULT '', "created_by" character varying(100) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_by" character varying(100), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_4a437a9a27e948726b8bb3e36ad" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_appointments_role" ON "appointments" ("role")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_entity_facts_as_of" ON "entity_facts" ("as_of")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_source_versions_from" ON "source_versions" ("source_id", "valid_from", "number")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_source_versions_document_version" ON "source_versions" ("document_version_id") WHERE "document_version_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_sources_catalog_key" ON "sources" ("catalog_key") WHERE "catalog_key" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "appointments" ADD CONSTRAINT "FK_appointments_org_unit" FOREIGN KEY ("org_unit_id") REFERENCES "org_units"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "source_versions" ADD CONSTRAINT "FK_source_versions_document_version" FOREIGN KEY ("document_version_id") REFERENCES "document_versions"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "source_versions" ADD CONSTRAINT "FK_source_versions_replaces" FOREIGN KEY ("replaces_id") REFERENCES "source_versions"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "source_versions" ADD CONSTRAINT "FK_source_versions_source" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sources" ADD CONSTRAINT "FK_sources_document" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "appointments"`);
    await queryRunner.query(`DROP TABLE "source_versions"`);
    await queryRunner.query(`DROP TABLE "sources"`);
    await queryRunner.query(`DROP TABLE "org_units"`);
    await queryRunner.query(`DROP TABLE "entity_facts"`);
  }
}
