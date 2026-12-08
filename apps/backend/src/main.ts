import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger, type LogLevel } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import type { AppConfiguration } from './config/configuration.js';
import { setupApp } from './setup-app.js';
import { runStartupChecks } from './startup-checks.js';

const LOG_LEVELS_BY_NAME: Record<string, LogLevel[]> = {
  error: ['error'],
  warn: ['error', 'warn'],
  info: ['error', 'warn', 'log'],
  log: ['error', 'warn', 'log'],
  debug: ['error', 'warn', 'log', 'debug'],
  verbose: ['error', 'warn', 'log', 'debug', 'verbose'],
};

async function bootstrap(): Promise<void> {
  const logLevelName = (process.env['LOG_LEVEL'] ?? 'info').toLowerCase();
  const logger = LOG_LEVELS_BY_NAME[logLevelName] ?? LOG_LEVELS_BY_NAME['info'];
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger });
  const config = app.get<ConfigService<AppConfiguration, true>>(ConfigService);

  try {
    await runStartupChecks(app);
  } catch (err) {
    new Logger('Bootstrap').error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  setupApp(app);
  // SIGTERM (deploy): onApplicationShutdown rimette in coda il download Normattiva in corso.
  app.enableShutdownHooks();

  await app.listen(config.get('port', { infer: true }));
}

void bootstrap();
