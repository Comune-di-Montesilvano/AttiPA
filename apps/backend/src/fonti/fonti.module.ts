import { Module } from '@nestjs/common';
import { FontiController } from './fonti.controller.js';
import { FontiService } from './fonti.service.js';
import { SourcesService } from './sources.service.js';

@Module({
  controllers: [FontiController],
  providers: [FontiService, SourcesService],
  exports: [FontiService, SourcesService],
})
export class FontiModule {}
