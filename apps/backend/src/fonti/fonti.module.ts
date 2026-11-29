import { Module } from '@nestjs/common';
import { FontiController } from './fonti.controller.js';
import { FontiService } from './fonti.service.js';

@Module({
  controllers: [FontiController],
  providers: [FontiService],
  exports: [FontiService],
})
export class FontiModule {}
