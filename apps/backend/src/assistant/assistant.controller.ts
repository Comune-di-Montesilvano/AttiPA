import { Body, Controller, HttpCode, HttpException, Param, ParseUUIDPipe, Post, Request, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AssistantStreamEvent, ConversationMessage, JwtOperatorPayload } from '@attipa/shared-types';
import { AssistantService } from './assistant.service.js';
import { SendMessageDto } from './dto/chat.dto.js';

@Controller('assistant/conversazioni/:id')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  /** Messaggio dell'operatore nella sua conversazione → risposta dell'assistente (salvata). */
  @Post('messaggi')
  send(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendMessageDto, @Request() req: { user: JwtOperatorPayload }): Promise<ConversationMessage> {
    return this.assistant.send(req.user.username, id, dto.testo);
  }

  /** Ferma la risposta in corso: 204; nessuna in corso: 409; conversazione di altri: 404. */
  @Post('interrompi')
  @HttpCode(204)
  interrupt(@Param('id', ParseUUIDPipe) id: string, @Request() req: { user: JwtOperatorPayload }): Promise<void> {
    return this.assistant.interrupt(req.user.username, id);
  }

  /**
   * Come `messaggi`, ma in streaming (SSE): passi, testo man mano, `fine` con il messaggio salvato. Gli errori prima
   * del primo evento (409, 404, 503) restano risposte HTTP normali; dopo, un evento `errore`. Se il client si
   * scollega il giro continua e la risposta resta salvata.
   */
  @Post('messaggi/stream')
  async stream(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMessageDto,
    @Request() req: { user: JwtOperatorPayload },
    @Res() res: Response,
  ): Promise<void> {
    let open = false;
    const write = (e: AssistantStreamEvent) => {
      if (!open) {
        // Proxy (nginx/Traefik) e browser non devono trattenere lo stream.
        res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
        res.flushHeaders();
        open = true;
      }
      if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`);
    };
    try {
      const messaggio = await this.assistant.send(req.user.username, id, dto.testo, new Date(), write);
      write({ tipo: 'fine', messaggio });
    } catch (e) {
      if (!open) throw e;
      write({ tipo: 'errore', messaggio: e instanceof HttpException ? e.message : 'Errore interno' });
    }
    res.end();
  }
}
