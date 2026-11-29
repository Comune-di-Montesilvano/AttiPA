import { Module } from '@nestjs/common';
import { NormeModule } from '../norme/norme.module.js';
import { TinnModule } from '../tinn/tinn.module.js';
import { TinnToolsService } from './tinn-tools.service.js';
import { ToolsService } from './tools.service.js';

@Module({
  imports: [TinnModule, NormeModule],
  providers: [TinnToolsService, ToolsService],
  exports: [ToolsService],
})
export class ToolsModule {}
