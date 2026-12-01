import { Module } from '@nestjs/common';
import { FontiModule } from '../fonti/fonti.module.js';
import { FontiToolsService } from '../fonti/fonti-tools.service.js';
import { NormeModule } from '../norme/norme.module.js';
import { TinnModule } from '../tinn/tinn.module.js';
import { ContextSettingsService } from './context-settings.service.js';
import { TinnToolsService } from './tinn-tools.service.js';
import { ToolsService } from './tools.service.js';

@Module({
  imports: [TinnModule, NormeModule, FontiModule],
  providers: [TinnToolsService, FontiToolsService, ToolsService, ContextSettingsService],
  exports: [ToolsService, ContextSettingsService],
})
export class ToolsModule {}
