import { IsIn, IsInt, IsOptional, IsString, IsUrl, MaxLength, Min, MinLength, Validate, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { ENTE_TIPI, type EnteTipo } from '@attipa/shared-types';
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
