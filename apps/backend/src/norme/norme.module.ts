import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module.js';
import { DocgenClient } from './docgen.client.js';
import { LawQueueService } from './law-queue.service.js';
import { NormattivaClient } from './normattiva.client.js';
import { NormeController } from './norme.controller.js';
import { NormeScheduler } from './norme.scheduler.js';
import { NormeService } from './norme.service.js';
import { NormeToolsService } from './norme-tools.service.js';

@Module({
  imports: [LlmModule],
  controllers: [NormeController],
  providers: [NormeService, NormeToolsService, NormeScheduler, DocgenClient, NormattivaClient, LawQueueService],
  exports: [NormeService, NormeToolsService, LawQueueService, DocgenClient],
})
export class NormeModule {}
