import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import type { AppConfiguration } from '../config/configuration.js';
import { NormeService } from './norme.service.js';

const JOB = 'norme-normattiva';

/** Controllo giornaliero delle leggi su Normattiva all'ora NORME_SYNC_HOUR (Europe/Rome). */
@Injectable()
export class NormeScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('NormeScheduler');
  private running: Promise<void> | null = null;

  constructor(
    private readonly config: ConfigService<AppConfiguration, true>,
    private readonly registry: SchedulerRegistry,
    private readonly norme: NormeService,
  ) {}

  onModuleInit(): void {
    const hour = this.config.get('norme', { infer: true }).syncHour;
    const job = CronJob.from({ cronTime: `0 0 ${hour} * * *`, timeZone: 'Europe/Rome', onTick: () => void this.run() });
    this.registry.addCronJob(JOB, job);
    job.start();
    // Passaggi fatti con regole vecchie: riclassificati in background, la ricerca resta disponibile.
    void this.norme.reclassify().catch((e: unknown) => this.log.error(`Riclassificazione dei passaggi non riuscita: ${e instanceof Error ? e.message : String(e)}`));
  }

  onModuleDestroy(): void {
    if (this.registry.doesExist('cron', JOB)) this.registry.deleteCronJob(JOB);
  }

  /** Un controllo alla volta; gli errori restano nel log. */
  run(): Promise<void> {
    this.running ??= this.norme
      .syncNormattiva()
      .then((r) => this.log.log(`Normattiva: ${r.checked} leggi controllate, ${r.updated} aggiornate, ${r.errors.length} errori`))
      .catch((e: unknown) => this.log.error(`Controllo Normattiva non riuscito: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }
}
