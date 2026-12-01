import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { ContextProfileDto } from '../../tools/dto/context-profile.dto.js';

export class CreateTokenDto {
  @IsString()
  @Length(1, 100)
  @Matches(/\S/, { message: 'nome vuoto' })
  name!: string;

  /** Giorni di validità (limite superiore da MCP_TOKEN_MAX_DAYS, controllato nel servizio). */
  @IsInt()
  @Min(1)
  @Max(365)
  days!: number;

  /** Profilo di contesto degli strumenti norme; assente = quello dell'assistente. */
  @IsOptional()
  @ValidateNested()
  @Type(() => ContextProfileDto)
  contextProfile?: ContextProfileDto;
}

/** PATCH /tokens/:id — null torna al profilo dell'assistente. */
export class TokenContextDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => ContextProfileDto)
  contextProfile!: ContextProfileDto | null;
}
