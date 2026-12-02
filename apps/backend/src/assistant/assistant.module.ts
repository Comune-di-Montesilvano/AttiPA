import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module.js';
import { ToolsModule } from '../tools/tools.module.js';
import { AssistantSettingsController } from './assistant-settings.controller.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';
import { ConversationsController } from './conversations.controller.js';
import { ConversationsScheduler } from './conversations.scheduler.js';
import { ConversationsService } from './conversations.service.js';

@Module({
  imports: [LlmModule, ToolsModule],
  providers: [AssistantService, ConversationsService, ConversationsScheduler],
  controllers: [AssistantController, AssistantSettingsController, ConversationsController],
  exports: [ConversationsService],
})
export class AssistantModule {}
