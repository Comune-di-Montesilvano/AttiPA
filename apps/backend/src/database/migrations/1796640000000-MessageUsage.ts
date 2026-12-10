import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Token e durata di ogni chiamata al modello nella risposta (mostrati all'operatore). */
export class MessageUsage1796640000000 implements MigrationInterface {
  name = 'MessageUsage1796640000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "conversation_messages" ADD "uso" jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "conversation_messages" DROP COLUMN "uso"`);
  }
}
