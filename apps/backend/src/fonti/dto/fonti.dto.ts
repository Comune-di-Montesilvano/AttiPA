import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUrl, IsUUID, Max, MaxLength, Min, MinLength, Validate, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { ENTE_TIPI, type EnteTipo, type FonteArea, type FonteValidita } from '@attipa/shared-types';
import { CalendarDate } from '../../norme/dto/norme.dto.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class FontiDateQuery {
  @IsOptional()
  @Validate(CalendarDate)
  data?: string;
}

export class EnteDto {
  @IsIn(ENTE_TIPI)
  tipo!: EnteTipo;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  nome!: string;

  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(1000)
  atUrl!: string | null;

  @ValidateIf((_, v) => v !== null && v !== undefined)
  @Validate(CalendarDate)
  fineMandato!: string | null;
}

export class EntityFactDto {
  @Validate(CalendarDate)
  asOf!: string;

  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(0)
  population?: number | null;

  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(0)
  employees?: number | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(255)
  source?: string;
}

export class OrgUnitDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  code!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name!: string;

  @Validate(CalendarDate)
  validFrom!: string;

  @ValidateIf((_, v) => v !== null && v !== undefined)
  @Validate(CalendarDate)
  validTo?: string | null;
}

const AREE: FonteArea[] = ['statuto_regolamenti', 'organizzazione', 'bilancio', 'performance', 'incarichi'];
const VALIDITA: FonteValidita[] = ['periodo', 'continua', 'atto_annuale', 'atto', 'incarico'];
const given = (_: object, v: unknown) => v !== null && v !== undefined;

export class SourceDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  catalogKey?: string;

  @ValidateIf((o: SourceDto) => !o.catalogKey)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;

  @ValidateIf((o: SourceDto) => !o.catalogKey)
  @IsIn(AREE)
  area?: FonteArea;

  @ValidateIf((o: SourceDto) => !o.catalogKey)
  @IsIn(VALIDITA)
  validity?: FonteValidita;

  @IsOptional()
  @IsBoolean()
  textRequired?: boolean;
}

export class PatchSourceDto {
  @ValidateIf(given)
  @IsString()
  @MaxLength(500)
  notApplicableReason?: string | null;

  @ValidateIf(given)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(1000)
  atUrl?: string | null;

  @ValidateIf(given)
  @IsUUID()
  documentId?: string | null;
}

export class SourceVersionDto {
  @ValidateIf(given)
  @IsInt()
  @Min(1900)
  @Max(2200)
  periodFrom?: number | null;

  @ValidateIf(given)
  @IsInt()
  @Min(1900)
  @Max(2200)
  periodTo?: number | null;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  organ!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  number!: string;

  @IsOptional()
  @IsIn(['generale', 'settore'])
  register?: 'generale' | 'settore';

  @ValidateIf(given)
  @IsString()
  @MaxLength(64)
  registerUnit?: string | null;

  @Validate(CalendarDate)
  actDate!: string;

  @ValidateIf(given)
  @Validate(CalendarDate)
  executiveDate?: string | null;

  @Validate(CalendarDate)
  validFrom!: string;

  @ValidateIf(given)
  @Validate(CalendarDate)
  validTo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  subject?: string;

  @ValidateIf(given)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(1000)
  atUrl?: string | null;

  @ValidateIf(given)
  @IsUUID()
  documentVersionId?: string | null;

  @ValidateIf(given)
  @IsUUID()
  replacesId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}
