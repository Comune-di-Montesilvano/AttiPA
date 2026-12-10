import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module.js';
import { NormeModule } from '../norme/norme.module.js';
import { ToolsModule } from '../tools/tools.module.js';
import { AssistantSettingsController } from './assistant-settings.controller.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';
import { ConversationsController } from './conversations.controller.js';
import { ConversationsScheduler } from './conversations.scheduler.js';
import { ConversationsService } from './conversations.service.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { RunsService } from './runs.service.js';

@Module({
  imports: [LlmModule, ToolsModule, NormeModule],
  providers: [AssistantService, ConversationsService, ConversationsScheduler, DocumentsService, RunsService],
  controllers: [AssistantController, AssistantSettingsController, ConversationsController, DocumentsController],
  exports: [ConversationsService, DocumentsService],
})
export class AssistantModule {}
