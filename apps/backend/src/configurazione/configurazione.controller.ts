import { BadRequestException, Controller, Get, Post, Query, Request, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { ConfigurazioneRiepilogo, JwtOperatorPayload } from '@attipa/shared-types';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { ConfigurazioneService } from './configurazione.service.js';

type Req = { user: JwtOperatorPayload };
/** Il file porta i PDF dei testi dell'ente (decine di MB). */
const MAX_FILE = 200 * 1024 * 1024;

/** Configurazione dell'ente da un'istanza all'altra (es. dal locale alla produzione): solo admin. */
@Controller('fonti/configurazione')
@Roles('admin')
export class ConfigurazioneController {
  constructor(private readonly configurazione: ConfigurazioneService) {}

  @Get()
  async export(): Promise<StreamableFile> {
    const name = `attipa-configurazione-${new Date().toISOString().slice(0, 10)}.json.gz`;
    return new StreamableFile(await this.configurazione.export(), { type: 'application/gzip', disposition: `attachment; filename="${name}"` });
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE, files: 1 } }))
  import(
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Query('anteprima') anteprima: string | undefined,
    @Request() req: Req,
  ): Promise<ConfigurazioneRiepilogo> {
    if (!file) throw new BadRequestException('Manca il file');
    return this.configurazione.import(file.buffer, anteprima !== 'true', req.user.username);
  }
}
