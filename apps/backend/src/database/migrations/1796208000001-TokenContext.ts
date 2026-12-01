import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Profilo di contesto proprio di un token MCP (null = quello dell'assistente). */
export class TokenContext1796208000001 implements MigrationInterface {
  name = 'TokenContext1796208000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "api_tokens" ADD "context_profile" jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "api_tokens" DROP COLUMN "context_profile"`);
  }
}
