import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Messaggio in scrittura di una conversazione, salvato man mano (non si perde ricaricando o cambiando PC). */
export class MessageDraft1796786400000 implements MigrationInterface {
  name = 'MessageDraft1796786400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "conversations" ADD "bozza" text NOT NULL DEFAULT ''`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "conversations" DROP COLUMN "bozza"`);
  }
}
