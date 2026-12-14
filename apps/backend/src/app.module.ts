import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard.js';
import { RolesGuard } from './auth/guards/roles.guard.js';
import { DatabaseModule } from './database/database.module.js';
import { TinnModule } from './tinn/tinn.module.js';
import { LlmModule } from './llm/llm.module.js';
import { AssistantModule } from './assistant/assistant.module.js';
import { TokensModule } from './tokens/tokens.module.js';
import { McpModule } from './mcp/mcp.module.js';
import { FontiModule } from './fonti/fonti.module.js';
import { NormeModule } from './norme/norme.module.js';
import { ConfigurazioneModule } from './configurazione/configurazione.module.js';
import configuration from './config/configuration.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
    }),
    // Job a orario (controllo giornaliero delle leggi su Normattiva).
    ScheduleModule.forRoot(),
    DatabaseModule,
    AuthModule,
    TinnModule,
    LlmModule,
    AssistantModule,
    TokensModule,
    McpModule,
    NormeModule,
    FontiModule,
    ConfigurazioneModule,
  ],
  controllers: [AppController],
  providers: [
    // Login obbligatorio su ogni rotta salvo @Public(), poi controllo dei ruoli (@Roles).
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
