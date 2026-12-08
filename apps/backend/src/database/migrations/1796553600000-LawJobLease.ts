import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Coda Normattiva: chi sta eseguendo un lavoro (nuovo a ogni presa), così solo lui ne scrive l'esito. */
export class LawJobLease1796553600000 implements MigrationInterface {
  name = 'LawJobLease1796553600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "law_imports" ADD "esecutore" uuid`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "law_imports" DROP COLUMN "esecutore"`);
  }
}
