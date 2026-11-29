import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, Request } from '@nestjs/common';
import type { CatalogoItem, EnteResponse, EnteSettings, EntityFactInfo, JwtOperatorPayload, OrgUnitInfo } from '@attipa/shared-types';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { EntityFactDto, EnteDto, FontiDateQuery, OrgUnitDto } from './dto/fonti.dto.js';
import { FontiService } from './fonti.service.js';

type Req = { user: JwtOperatorPayload };

/** Fonti dell'ente: lettura per tutti, modifiche solo admin. */
@Controller('fonti')
export class FontiController {
  constructor(private readonly fonti: FontiService) {}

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
}
