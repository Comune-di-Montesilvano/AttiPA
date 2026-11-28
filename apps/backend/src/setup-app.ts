import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

/** Impostazioni HTTP comuni all'app e ai test di integrazione. */
export function setupApp(app: NestExpressApplication): void {
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  // Bozze di regolamenti in Markdown oltre i 100 kB di default di Express (testi unici, allegati).
  app.useBodyParser('json', { limit: '10mb' });
}
