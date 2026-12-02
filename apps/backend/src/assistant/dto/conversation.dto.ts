import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  ValidateNested,
} from 'class-validator';
import type { AttivitaAtto, TipoAtto } from '@attipa/shared-types';

export const AZIONI: AttivitaAtto[] = ['scrivere', 'revisionare', 'parere'];
export const TIPI: TipoAtto[] = ['determina', 'delibera', 'ordinanza', 'regolamento', 'bando', 'capitolato', 'altro'];
export const MAX_DOCUMENTI_INTERVISTA = 5;

export class IntervistaDocumentoDto {
  @IsIn(TIPI)
  tipo!: TipoAtto;

  @IsOptional()
  @IsString()
  @Length(1, 80)
  tipoLibero?: string;
}

export class IntervistaDto {
  @IsIn(AZIONI)
  azione!: AttivitaAtto;

  @IsArray()
  @ArrayMaxSize(MAX_DOCUMENTI_INTERVISTA)
  @ValidateNested({ each: true })
  @Type(() => IntervistaDocumentoDto)
  documenti!: IntervistaDocumentoDto[];
}

export class CreateConversationDto {
  @IsDefined()
  @ValidateNested()
  @Type(() => IntervistaDto)
  intervista!: IntervistaDto;
}

export class UpdateConversationDto {
  @IsOptional()
  @IsString()
  @Length(1, 200)
  titolo?: string;

  @IsOptional()
  @IsBoolean()
  fissata?: boolean;
}

export class RetentionDto {
  @IsInt()
  mesi!: number;
}

/** Campi del multipart di POST /assistant/conversazioni/:id/documenti (il file è a parte). */
export class AddDocumentDto {
  @IsIn(TIPI)
  tipo!: TipoAtto;

  @IsOptional()
  @IsString()
  @Length(1, 80)
  tipoLibero?: string;

  @IsIn(AZIONI)
  azione!: AttivitaAtto;
}
