import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Request } from '@nestjs/common';
import type { ConversationDetail, ConversationSummary, JwtOperatorPayload } from '@attipa/shared-types';
import { ConversationsService } from './conversations.service.js';
import { CreateConversationDto, UpdateConversationDto } from './dto/conversation.dto.js';

type Req = { user: JwtOperatorPayload };

/** Conversazioni dell'assistente: ognuno vede solo le proprie. */
@Controller('assistant/conversazioni')
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get()
  list(@Request() req: Req): Promise<ConversationSummary[]> {
    return this.conversations.list(req.user.username);
  }

  @Post()
  create(@Body() dto: CreateConversationDto, @Request() req: Req): Promise<ConversationDetail> {
    return this.conversations.create(req.user.username, dto.intervista);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req): Promise<ConversationDetail> {
    return this.conversations.get(req.user.username, id);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateConversationDto, @Request() req: Req): Promise<ConversationSummary> {
    return this.conversations.update(req.user.username, id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req): Promise<void> {
    return this.conversations.remove(req.user.username, id);
  }
}
