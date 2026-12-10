import { Body, Controller, Delete, Get, HttpCode, HttpException, Param, ParseUUIDPipe, Post, Request, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AssistantRun, AssistantStreamEvent, ConversationMessage, JwtOperatorPayload, QueuedMessage } from '@attipa/shared-types';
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

  /** Messaggio in coda: parte appena il modello è libero (subito, se lo è), anche senza nessuno collegato. */
  @Post('coda')
  enqueue(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendMessageDto, @Request() req: { user: JwtOperatorPayload }): Promise<QueuedMessage> {
    return this.assistant.enqueue(req.user.username, id, dto.testo);
  }

  /** Interrompe il giro in corso e manda la coda (o la manda subito se il modello è libero). */
  @Post('coda/invia-subito')
  @HttpCode(204)
  sendNow(@Param('id', ParseUUIDPipe) id: string, @Request() req: { user: JwtOperatorPayload }): Promise<void> {
    return this.assistant.sendNow(req.user.username, id);
  }

  @Delete('coda/:itemId')
  @HttpCode(204)
  dequeue(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Request() req: { user: JwtOperatorPayload },
  ): Promise<void> {
    return this.assistant.dequeue(req.user.username, id, itemId);
  }

  /** Dettaglio di un giro: chiamate con il ragionamento, passi, esito. */
  @Get('giri/:giroId')
  run(@Param('id', ParseUUIDPipe) id: string, @Param('giroId', ParseUUIDPipe) giroId: string, @Request() req: { user: JwtOperatorPayload }): Promise<AssistantRun> {
    return this.assistant.getRun(req.user.username, id, giroId);
  }

  /**
   * Canale live (SSE) della conversazione: coda, giro in corso completo, poi i suoi eventi e quelli dei giri dopo.
   * Resta aperto finché il client non chiude.
   */
  @Get('live')
  async live(@Param('id', ParseUUIDPipe) id: string, @Request() req: { user: JwtOperatorPayload }, @Res() res: Response): Promise<void> {
    const pending: AssistantStreamEvent[] = [];
    let ready = false;
    const write = (e: AssistantStreamEvent) => {
      if (!ready) pending.push(e);
      else if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`);
    };
    // Chiusura registrata subito: il client può andarsene mentre l'iscrizione legge il DB.
    let closed = false;
    let cleanup = () => undefined as void;
    res.on('close', () => {
      closed = true;
      cleanup();
    });
    // 404 prima degli header se la conversazione non è dell'operatore.
    const unsubscribe = await this.assistant.subscribe(req.user.username, id, write);
    if (closed) {
      unsubscribe();
      return;
    }
    res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    ready = true;
    for (const e of pending) write(e);
    // Commento periodico: i proxy non chiudono il canale inattivo.
    const ping = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 15_000);
    cleanup = () => {
      clearInterval(ping);
      unsubscribe();
    };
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
