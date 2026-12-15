import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Request,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type {
  JwtOperatorPayload,
  NormaDetail,
  NormaDraft,
  NormaPublishResult,
  NormaQueued,
  NormaSearchResult,
  NormaSummary,
  NormaTesto,
  CatalogResponse,
  NormaSyncStarted,
} from '@attipa/shared-types';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { ChunkScope } from './chunks.js';
import { DateQuery, ListQuery, NormattivaDto, SearchQuery, UpdateDraftDto, UploadDto } from './dto/norme.dto.js';
import { NormeService, type UploadedDoc } from './norme.service.js';

/** Dimensione massima di un file caricato (come docgen). */
const MAX_UPLOAD = 20 * 1024 * 1024;

type Req = { user: JwtOperatorPayload };

/** Tipi dei file caricabili (docgen); altrimenti binario generico. */
const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  rtf: 'application/rtf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
};

/** Content-Disposition con nome ASCII di ripiego e nome UTF-8 (RFC 6266). */
export const attachment = (name: string): string =>
  `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

/** Leggi e regolamenti: lettura per tutti, import e pubblicazione per gli admin. */
@Controller('norme')
export class NormeController {
  constructor(private readonly norme: NormeService) {}

  @Get()
  list(@Query() q: ListQuery, @Request() req: Req): Promise<NormaSummary[]> {
    return this.norme.list(req.user, { kind: q.kind, date: q.data });
  }

  @Get('cerca')
  search(@Query() q: SearchQuery): Promise<NormaSearchResult> {
    const extra = (q.includi?.split(',') ?? []).map((s) => (s === 'allegati' ? 'allegato' : 'transitorie') as ChunkScope);
    return this.norme.search(q.q, { date: q.data, kind: q.kind, limit: q.limit, scopes: ['corpo', ...extra] });
  }

  @Get('versioni/:id')
  @Roles('admin')
  version(@Param('id', new ParseUUIDPipe()) id: string): Promise<NormaDraft> {
    return this.norme.version(id);
  }

  /** Testo di una versione: pubblicata per tutti, bozza solo per gli admin. */
  @Get('versioni/:id/testo')
  testo(@Param('id', new ParseUUIDPipe()) id: string, @Request() req: Req): Promise<NormaTesto> {
    return this.norme.testo(req.user, id);
  }

  /** File originale caricato, sempre come allegato (mai interpretato dal browser nella pagina). */
  @Get('versioni/:id/originale')
  async originale(@Param('id', new ParseUUIDPipe()) id: string, @Request() req: Req, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const f = await this.norme.originale(req.user, id);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(f.data, { type: MIME[f.type ?? ''] ?? 'application/octet-stream', disposition: attachment(f.name) });
  }

  /** Catalogo leggi per il tipo di ente: stato dei download (lettura per tutti). */
  @Get('catalogo')
  catalog(): Promise<CatalogResponse> {
    return this.norme.catalogStatus();
  }

  @Post('catalogo/riprova')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  retryCatalog(): Promise<{ rimessi: number }> {
    return this.norme.retryCatalog();
  }

  @Get(':id')
  detail(@Param('id', new ParseUUIDPipe()) id: string, @Query() q: DateQuery, @Request() req: Req): Promise<NormaDetail> {
    return this.norme.detail(req.user, id, q.data);
  }

  @Post('normattiva')
  @Roles('admin')
  async addNormattiva(@Body() dto: NormattivaDto, @Request() req: Req, @Res({ passthrough: true }) res: Response): Promise<NormaDetail | NormaQueued> {
    const out = await this.norme.addNormattiva(req.user, dto.ref, dto.reference);
    // Ancora in coda: 202, il download prosegue e la legge comparirà nell'elenco.
    if ('stato' in out) res.status(HttpStatus.ACCEPTED);
    return out;
  }

  @Post('normattiva/aggiorna')
  @Roles('admin')
  @HttpCode(HttpStatus.ACCEPTED)
  syncNormattiva(): Promise<NormaSyncStarted> {
    // Controllo completo in background: con il catalogo dura ore, la pagina Catalogo leggi ne mostra l'avanzamento.
    return this.norme.startFullSync();
  }


  @Post('upload')
  @Roles('admin')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD, files: 1 } }))
  upload(@UploadedFile() file: UploadedDoc | undefined, @Body() dto: UploadDto, @Request() req: Req): Promise<NormaDraft> {
    return this.norme.upload(req.user, file, dto.documentId, dto.kind);
  }

  @Put('versioni/:id')
  @Roles('admin')
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateDraftDto): Promise<NormaDraft> {
    return this.norme.updateDraft(id, dto);
  }

  @Post('versioni/:id/pubblica')
  @Roles('admin')
  publish(@Param('id', new ParseUUIDPipe()) id: string): Promise<NormaPublishResult> {
    return this.norme.publish(id);
  }

  @Delete('versioni/:id')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteDraft(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.norme.deleteDraft(id);
  }

  @Post(':id/archivia')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  archive(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.norme.archive(id);
  }

  @Post('embedding/ricalcola')
  @Roles('admin')
  reembed(): Promise<{ chunks: number }> {
    return this.norme.reembed();
  }
}
