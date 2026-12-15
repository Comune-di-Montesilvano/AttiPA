import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  isURL,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ENTE_TIPI, FONTE_AREE, type EnteTipo, type AppointmentRole, type FonteArea, type FonteValidita } from '@attipa/shared-types';
import { CalendarDate } from '../../norme/dto/norme.dto.js';
import { AT_RAMI } from '../catalog.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class FontiDateQuery {
  @IsOptional()
  @Validate(CalendarDate)
  data?: string;
}

/** Pagine dei rami di Amministrazione Trasparente: solo rami del catalogo, indirizzi http(s). */
@ValidatorConstraint({ name: 'atRami' })
export class AtRami implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    return Object.entries(value).every(
      ([k, v]) => AT_RAMI.has(k) && typeof v === 'string' && v.length <= 1000 && isURL(v, { protocols: ['http', 'https'], require_protocol: true }),
    );
  }

  defaultMessage(): string {
    return 'atRami: rami del catalogo con indirizzi http(s)';
  }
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

  @IsOptional()
  @Validate(AtRami)
  atRami?: Record<string, string>;
}

export class EntityFactDto {
  @Validate(CalendarDate)
  asOf!: string;

  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  population?: number | null;

  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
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
  @IsIn(FONTE_AREE)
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

export const APPOINTMENT_ROLES: AppointmentRole[] = [
  'dirigente',
  'responsabile_servizio',
  'eq',
  'segretario',
  'vicesegretario',
  'rpct',
  'rtd',
  'dpo',
  'datore_lavoro',
  'gestore_antiriciclaggio',
  'responsabile_conservazione',
  'oiv_ndv',
  'revisore',
  'altro',
];

export class AppointmentsQuery {
  @IsOptional()
  @Validate(CalendarDate)
  data?: string;

  @IsOptional()
  @IsIn(APPOINTMENT_ROLES)
  ruolo?: AppointmentRole;
}

export class AppointmentDto {
  @IsIn(APPOINTMENT_ROLES)
  role!: AppointmentRole;

  @ValidateIf(given)
  @Transform(trim)
  @IsString()
  @MaxLength(255)
  roleLabel?: string | null;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  person!: string;

  @ValidateIf(given)
  @IsUUID()
  orgUnitId?: string | null;

  @IsOptional()
  @IsBoolean()
  interim?: boolean;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  actType!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  actNumber!: string;

  @Validate(CalendarDate)
  actDate!: string;

  @Validate(CalendarDate)
  validFrom!: string;

  @ValidateIf(given)
  @Validate(CalendarDate)
  validTo?: string | null;

  @IsOptional()
  @IsBoolean()
  tiedToMandate?: boolean;

  @ValidateIf(given)
  @Validate(CalendarDate)
  revokedOn?: string | null;

  @ValidateIf(given)
  @IsString()
  @MaxLength(255)
  revokedByAct?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}

export class VigentiQuery extends FontiDateQuery {
  @IsOptional()
  @IsIn(FONTE_AREE)
  area?: FonteArea;
}

export class ChapterNoteDto {
  @IsIn(['S', 'E'])
  tipo!: 'S' | 'E';

  @IsInt()
  @Min(1)
  @Max(9_999_999)
  capitolo!: number;

  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(0)
  @Max(9_999)
  articolo!: number | null;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  testo!: string;

  @Validate(CalendarDate)
  validFrom!: string;

  @ValidateIf((_, v) => v !== null && v !== undefined)
  @Validate(CalendarDate)
  validTo!: string | null;
}
