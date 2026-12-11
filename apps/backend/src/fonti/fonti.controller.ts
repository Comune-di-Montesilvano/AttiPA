import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, Request } from '@nestjs/common';
import type { CatalogoItem, ChecklistResponse, EnteResponse, EnteSettings, EntityFactInfo, Fonte, FonteVersione, Incarico, JwtOperatorPayload, NotaCapitolo, OrgUnitInfo, VigentiResponse } from '@attipa/shared-types';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { AppointmentDto, AppointmentsQuery, ChapterNoteDto, EntityFactDto, EnteDto, FontiDateQuery, OrgUnitDto, PatchSourceDto, SourceDto, SourceVersionDto, VigentiQuery } from './dto/fonti.dto.js';
import { AppointmentsService } from './appointments.service.js';
import { ChapterNotesService } from './chapter-notes.service.js';
import { FontiService } from './fonti.service.js';
import { SourcesService } from './sources.service.js';

type Req = { user: JwtOperatorPayload };

/** Fonti dell'ente: lettura per tutti, modifiche solo admin. */
@Controller('fonti')
export class FontiController {
  constructor(
    private readonly fonti: FontiService,
    private readonly sources: SourcesService,
    private readonly appointments: AppointmentsService,
    private readonly notes: ChapterNotesService,
  ) {}

  @Get('ente')
  ente(): Promise<EnteResponse> {
    return this.fonti.enteResponse();
  }

  @Put('ente')
  @Roles('admin')
  setEnte(@Body() dto: EnteDto, @Request() req: Req): Promise<EnteSettings> {
    return this.fonti.setEnte(dto, req.user.username);
  }

  @Post('ente/dati')
  @Roles('admin')
  addFact(@Body() dto: EntityFactDto, @Request() req: Req): Promise<EntityFactInfo> {
    return this.fonti.addFact(dto, req.user.username);
  }

  @Delete('ente/dati/:id')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteFact(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.fonti.deleteFact(id);
  }

  @Get('catalogo')
  catalogo(@Query() q: FontiDateQuery): Promise<CatalogoItem[]> {
    return this.fonti.catalogo(q.data);
  }

  @Get('strutture')
  units(): Promise<OrgUnitInfo[]> {
    return this.fonti.units();
  }

  @Post('strutture')
  @Roles('admin')
  createUnit(@Body() dto: OrgUnitDto, @Request() req: Req): Promise<OrgUnitInfo> {
    return this.fonti.createUnit(dto, req.user.username);
  }

  @Put('strutture/:id')
  @Roles('admin')
  updateUnit(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: OrgUnitDto, @Request() req: Req): Promise<OrgUnitInfo> {
    return this.fonti.updateUnit(id, dto, req.user.username);
  }

  @Delete('strutture/:id')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteUnit(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.fonti.deleteUnit(id);
  }

  @Get('note-capitoli')
  chapterNotes(): Promise<NotaCapitolo[]> {
    return this.notes.list();
  }

  @Post('note-capitoli')
  @Roles('admin')
  createChapterNote(@Body() dto: ChapterNoteDto, @Request() req: Req): Promise<NotaCapitolo> {
    return this.notes.create(dto, req.user.username);
  }

  @Put('note-capitoli/:id')
  @Roles('admin')
  updateChapterNote(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ChapterNoteDto, @Request() req: Req): Promise<NotaCapitolo> {
    return this.notes.update(id, dto, req.user.username);
  }

  @Delete('note-capitoli/:id')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteChapterNote(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.notes.remove(id);
  }

  // Rotte statiche prima di quelle con :id.
  @Get('checklist')
  checklist(@Query() q: FontiDateQuery): Promise<ChecklistResponse> {
    return this.fonti.checklist(q.data);
  }

  /** Estremi in vigore e incarichi attivi, con la citazione per le premesse. */
  @Get('vigenti')
  vigenti(@Query() q: VigentiQuery): Promise<VigentiResponse> {
    return this.fonti.vigenti(q.data, q.area);
  }

  @Get('incarichi')
  listAppointments(@Query() q: AppointmentsQuery): Promise<Incarico[]> {
    return this.appointments.list(q);
  }

  @Post('incarichi')
  @Roles('admin')
  createAppointment(@Body() dto: AppointmentDto, @Request() req: Req): Promise<Incarico> {
    return this.appointments.create(dto, req.user.username);
  }

  /** Modifica e revoca (`revokedOn`, `revokedByAct`). */
  @Put('incarichi/:id')
  @Roles('admin')
  updateAppointment(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: AppointmentDto, @Request() req: Req): Promise<Incarico> {
    return this.appointments.update(id, dto, req.user.username);
  }

  @Get()
  list(): Promise<Fonte[]> {
    return this.sources.list();
  }

  @Post()
  @Roles('admin')
  create(@Body() dto: SourceDto, @Request() req: Req): Promise<Fonte> {
    return this.sources.create(dto, req.user.username);
  }

  @Put('versioni/:id')
  @Roles('admin')
  updateVersion(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SourceVersionDto, @Request() req: Req): Promise<FonteVersione> {
    return this.sources.updateVersion(id, dto, req.user.username);
  }

  @Delete('versioni/:id')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteVersion(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.sources.deleteVersion(id);
  }

  @Patch(':id')
  @Roles('admin')
  patch(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: PatchSourceDto, @Request() req: Req): Promise<Fonte> {
    return this.sources.patch(id, dto, req.user.username);
  }

  @Delete(':id')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.sources.remove(id);
  }

  @Get(':id/versioni')
  versions(@Param('id', new ParseUUIDPipe()) id: string): Promise<FonteVersione[]> {
    return this.sources.versions(id);
  }

  @Post(':id/versioni')
  @Roles('admin')
  createVersion(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SourceVersionDto, @Request() req: Req): Promise<FonteVersione> {
    return this.sources.createVersion(id, dto, req.user.username);
  }
}
