import { Body, Controller, Get, Put, Request } from '@nestjs/common';
import type { ContextProfile, JwtOperatorPayload, RetentionSettings } from '@attipa/shared-types';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { ContextSettingsService } from '../tools/context-settings.service.js';
import { ContextProfileDto } from '../tools/dto/context-profile.dto.js';
import { RetentionDto } from './dto/conversation.dto.js';

/** Impostazioni dell'assistente: profilo di contesto e conservazione delle conversazioni (lette da tutti, scritte dall'admin). */
@Controller('assistant/impostazioni')
export class AssistantSettingsController {
  constructor(private readonly settings: ContextSettingsService) {}

  @Get()
  get(): Promise<ContextProfile> {
    return this.settings.profile();
  }

  @Put()
  @Roles('admin')
  save(@Body() dto: ContextProfileDto, @Request() req: { user: JwtOperatorPayload }): Promise<ContextProfile> {
    return this.settings.save(dto, req.user.username);
  }

  @Get('conservazione')
  retention(): Promise<RetentionSettings> {
    return this.settings.retention();
  }

  @Put('conservazione')
  @Roles('admin')
  saveRetention(@Body() dto: RetentionDto, @Request() req: { user: JwtOperatorPayload }): Promise<RetentionSettings> {
    return this.settings.saveRetention(dto, req.user.username);
  }
}
