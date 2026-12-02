import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Request,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { ConversationDocumentInfo, JwtOperatorPayload } from '@attipa/shared-types';
import { DocumentsService, type UploadedFileLike } from './documents.service.js';
import { AddDocumentDto } from './dto/conversation.dto.js';

type Req = { user: JwtOperatorPayload };
type Upload = { originalname: string; buffer: Buffer };

/** Dimensione massima di un modello caricato (come docgen). */
const MAX_UPLOAD = 20 * 1024 * 1024;
const fileOf = (f: Upload | undefined): UploadedFileLike | undefined => (f ? { name: f.originalname, data: f.buffer } : undefined);
const rtf = (data: Buffer, name: string) => new StreamableFile(data, { type: 'application/rtf', disposition: `attachment; filename="${name}"` });

/** Documenti di una conversazione: solo del proprietario (per gli altri 404). */
@Controller('assistant/conversazioni/:id')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Post('documenti')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD, files: 1 } }))
  add(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Upload | undefined,
    @Body() dto: AddDocumentDto,
    @Request() req: Req,
  ): Promise<ConversationDocumentInfo> {
    const f = fileOf(file);
    return this.documents.add(req.user.username, id, { ...dto, ...(f ? { file: f } : {}) });
  }

  @Put('documenti/:numero')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD, files: 1 } }))
  replace(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('numero', ParseIntPipe) numero: number,
    @UploadedFile() file: Upload | undefined,
    @Request() req: Req,
  ): Promise<ConversationDocumentInfo> {
    return this.documents.replace(req.user.username, id, numero, fileOf(file));
  }

  @Delete('documenti/:numero')
  remove(@Param('id', ParseUUIDPipe) id: string, @Param('numero', ParseIntPipe) numero: number, @Request() req: Req): Promise<void> {
    return this.documents.remove(req.user.username, id, numero);
  }

  @Post('documenti/:numero/annulla')
  undo(@Param('id', ParseUUIDPipe) id: string, @Param('numero', ParseIntPipe) numero: number, @Request() req: Req): Promise<ConversationDocumentInfo> {
    return this.documents.undo(req.user.username, id, numero);
  }

  @Post('documenti/:numero/approva')
  approve(@Param('id', ParseUUIDPipe) id: string, @Param('numero', ParseIntPipe) numero: number, @Request() req: Req): Promise<ConversationDocumentInfo> {
    return this.documents.approve(req.user.username, id, numero);
  }

  @Get('documenti/:numero/rtf')
  async download(@Param('id', ParseUUIDPipe) id: string, @Param('numero', ParseIntPipe) numero: number, @Request() req: Req): Promise<StreamableFile> {
    const { name, data } = await this.documents.download(req.user.username, id, numero);
    return rtf(data, name);
  }

  @Get('messaggi/:mid/rtf')
  async messageRtf(@Param('id', ParseUUIDPipe) id: string, @Param('mid', ParseUUIDPipe) mid: string, @Request() req: Req): Promise<StreamableFile> {
    return rtf(await this.documents.messageRtf(req.user.username, id, mid), 'risposta.rtf');
  }
}
