import { Body, Controller, Param, ParseUUIDPipe, Post, Request } from '@nestjs/common';
import type { ConversationMessage, JwtOperatorPayload } from '@attipa/shared-types';
import { AssistantService } from './assistant.service.js';
import { SendMessageDto } from './dto/chat.dto.js';

@Controller('assistant/conversazioni/:id')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  /** Messaggio dell'operatore nella sua conversazione → risposta dell'assistente (salvata). */
  @Post('messaggi')
  send(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendMessageDto, @Request() req: { user: JwtOperatorPayload }): Promise<ConversationMessage> {
    return this.assistant.send(req.user.username, id, dto.testo, new Date(), { ragiona: dto.ragiona === true });
  }
}
