import { Module } from '@nestjs/common';
import { AppointmentsService } from './appointments.service.js';
import { ChapterNotesService } from './chapter-notes.service.js';
import { FontiController } from './fonti.controller.js';
import { FontiService } from './fonti.service.js';
import { SourcesService } from './sources.service.js';

@Module({
  controllers: [FontiController],
  providers: [FontiService, SourcesService, AppointmentsService, ChapterNotesService],
  exports: [FontiService, SourcesService, AppointmentsService, ChapterNotesService],
})
export class FontiModule {}
