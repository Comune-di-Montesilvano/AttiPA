import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module.js';
import { DocgenClient } from './docgen.client.js';
import { NormattivaClient } from './normattiva.client.js';
import { NormeController } from './norme.controller.js';
import { NormeService } from './norme.service.js';

@Module({
  imports: [LlmModule],
  controllers: [NormeController],
  providers: [NormeService, DocgenClient, NormattivaClient],
  exports: [NormeService],
})
export class NormeModule {}
