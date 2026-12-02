import { IsIn, IsInt, IsOptional } from 'class-validator';
import type { ContextPreset } from '@attipa/shared-types';

/**
 * Profilo di contesto ricevuto dal frontend. Solo forma e tipi: i limiti li applica
 * normalizeContextProfile (valori fuori limite riportati nei limiti, non rifiutati).
 */
export class ContextProfileDto {
  @IsIn(['piccolo', 'medio', 'grande', 'personalizzato'])
  preset!: ContextPreset;

  @IsOptional()
  @IsInt()
  maxChars?: number;

  @IsOptional()
  @IsInt()
  results?: number;

  @IsOptional()
  @IsInt()
  excerptChars?: number;

  @IsOptional()
  @IsInt()
  perDocument?: number;

  @IsOptional()
  @IsInt()
  meaningOnly?: number;

  @IsOptional()
  @IsInt()
  historyChars?: number;
}
