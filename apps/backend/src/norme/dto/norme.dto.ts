import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { DocumentKind } from '@attipa/shared-types';

export const KINDS: DocumentKind[] = ['legge', 'regolamento', 'piano', 'modello', 'atto_tipo'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** AAAA-MM-GG di un giorno che esiste (2025-02-30 no). */
@ValidatorConstraint({ name: 'calendarDate' })
export class CalendarDate implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }

  defaultMessage(): string {
    return 'data nel formato AAAA-MM-GG';
  }
}

export class ListQuery {
  @IsOptional()
  @IsIn(KINDS)
  kind?: DocumentKind;

  @IsOptional()
  @Validate(CalendarDate)
  data?: string;
}

export class DateQuery {
  @IsOptional()
  @Validate(CalendarDate)
  data?: string;
}

export class SearchQuery extends ListQuery {
  @IsString()
  @MinLength(2)
  @MaxLength(500)
  q!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number;

  /** Parti da aggiungere al corpo, separate da virgola: «allegati», «transitorie». */
  @IsOptional()
  @IsString()
  @Matches(/^(allegati|transitorie)(,(allegati|transitorie))?$/)
  includi?: string;
}

export class NormattivaDto {
  /** URN Normattiva o permalink. */
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  ref!: string;

  /** Estremi; assenti = ricavati dall'URN. */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  reference?: string;
}

export const UPLOAD_KINDS = ['regolamento', 'piano'] as const;

export class UploadDto {
  /** Nuova versione di un regolamento esistente. */
  @IsOptional()
  @IsUUID()
  documentId?: string;

  /** Tipo di un documento nuovo (ignorato per le nuove versioni): piano per DUP e PIAO. */
  @IsOptional()
  @IsIn(UPLOAD_KINDS)
  kind?: 'regolamento' | 'piano';
}

export class UpdateDraftDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  reference?: string;

  @IsOptional()
  @Validate(CalendarDate)
  validFrom?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(9_000_000)
  markdown?: string;
}
