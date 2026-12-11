import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Request } from '@nestjs/common';
import type { ConversationDetail, ConversationSummary, JwtOperatorPayload } from '@attipa/shared-types';
import { ConversationsService } from './conversations.service.js';
import { CreateConversationDto, DraftDto, ListConversationsQuery, ToActDto, UpdateConversationDto } from './dto/conversation.dto.js';

type Req = { user: JwtOperatorPayload };

/** Conversazioni dell'assistente: ognuno vede solo le proprie. */
@Controller('assistant/conversazioni')
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get()
  list(@Query() q: ListConversationsQuery, @Request() req: Req): Promise<ConversationSummary[]> {
    return this.conversations.list(req.user.username, q.tipo);
  }

  @Post()
  create(@Body() dto: CreateConversationDto, @Request() req: Req): Promise<ConversationDetail> {
    if (dto.tipo === 'chat') return this.conversations.createChat(req.user.username);
    return this.conversations.create(req.user.username, dto.intervista!);
  }

  /** Una chat diventa un atto: messaggi conservati, documenti già caricati con tipo e attività dell'intervista. */
  @Post(':id/atto')
  toAct(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ToActDto, @Request() req: Req): Promise<ConversationDetail> {
    return this.conversations.toAct(req.user.username, id, dto.intervista);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req): Promise<ConversationDetail> {
    return this.conversations.get(req.user.username, id);
  }

  /** Messaggio in scrittura, salvato man mano dalla pagina. */
  @Put(':id/bozza')
  @HttpCode(204)
  saveDraft(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DraftDto, @Request() req: Req): Promise<void> {
    return this.conversations.saveDraft(req.user.username, id, dto.testo);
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
