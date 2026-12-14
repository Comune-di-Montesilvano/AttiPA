import { Module } from '@nestjs/common';
import { NormeModule } from '../norme/norme.module.js';
import { ConfigurazioneController } from './configurazione.controller.js';
import { ConfigurazioneService } from './configurazione.service.js';

@Module({
  imports: [NormeModule],
  controllers: [ConfigurazioneController],
  providers: [ConfigurazioneService],
})
export class ConfigurazioneModule {}
