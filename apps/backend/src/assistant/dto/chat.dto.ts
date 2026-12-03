import { IsString, Length } from 'class-validator';

/** POST /assistant/conversazioni/:id/messaggi */
export class SendMessageDto {
  @IsString()
  @Length(1, 8000)
  testo!: string;
}
