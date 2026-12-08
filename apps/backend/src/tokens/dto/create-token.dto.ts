import { Type } from 'class-transformer';
import { IsInt, IsObject, IsOptional, IsString, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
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

/** PATCH /tokens/:id — null torna al profilo dell'assistente; il campo è obbligatorio (corpo vuoto = 400). */
export class TokenContextDto {
  @ValidateIf((o: TokenContextDto) => o.contextProfile !== null)
  @IsObject()
  @ValidateNested()
  @Type(() => ContextProfileDto)
  contextProfile!: ContextProfileDto | null;
}
