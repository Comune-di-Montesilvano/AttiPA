import { Module } from '@nestjs/common';
import { AppointmentsService } from './appointments.service.js';
import { FontiController } from './fonti.controller.js';
import { FontiService } from './fonti.service.js';
import { SourcesService } from './sources.service.js';

@Module({
  controllers: [FontiController],
  providers: [FontiService, SourcesService, AppointmentsService],
  exports: [FontiService, SourcesService, AppointmentsService],
})
export class FontiModule {}
