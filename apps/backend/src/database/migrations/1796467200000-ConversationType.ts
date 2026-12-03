import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Chat classica accanto agli atti: le chat non hanno intervista. Le conversazioni esistenti sono atti. */
export class ConversationType1796467200000 implements MigrationInterface {
  name = 'ConversationType1796467200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "conversations" ADD "tipo" varchar(10) NOT NULL DEFAULT 'atto' CONSTRAINT "CHK_conversations_tipo" CHECK ("tipo" IN ('chat', 'atto'))`,
    );
    await queryRunner.query(`ALTER TABLE "conversations" ALTER COLUMN "intervista" DROP NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM "conversations" WHERE "tipo" = 'chat'`);
    await queryRunner.query(`ALTER TABLE "conversations" ALTER COLUMN "intervista" SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE "conversations" DROP COLUMN "tipo"`);
  }
}
