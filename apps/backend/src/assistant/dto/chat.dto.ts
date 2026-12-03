import { IsBoolean, IsOptional, IsString, Length } from 'class-validator';

/** POST /assistant/conversazioni/:id/messaggi */
export class SendMessageDto {
  @IsString()
  @Length(1, 8000)
  testo!: string;

  /** «Ragiona»: risposta finale con il ragionamento del modello. */
  @IsOptional()
  @IsBoolean()
  ragiona?: boolean;
}
