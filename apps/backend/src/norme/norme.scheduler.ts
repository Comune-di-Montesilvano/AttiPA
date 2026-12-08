import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import type { AppConfiguration } from '../config/configuration.js';
import { NormeService } from './norme.service.js';

const JOB = 'norme-normattiva';
const REPEALS = 'norme-abrogazioni';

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
    const job = CronJob.from({ cronTime: `0 0 ${hour} * * *`, timeZone: 'Europe/Rome', onTick: () => void this.tick() });
    this.registry.addCronJob(JOB, job);
    job.start();
    // Abrogazioni: una volta a settimana, mezz'ora dopo il controllo giornaliero della domenica.
    const repeals = CronJob.from({ cronTime: `0 30 ${hour} * * 0`, timeZone: 'Europe/Rome', onTick: () => void this.repeals() });
    this.registry.addCronJob(REPEALS, repeals);
    repeals.start();
    // Passaggi fatti con regole vecchie: riclassificati in background, la ricerca resta disponibile.
    void this.norme
      .reclassify()
      .catch((e: unknown) => this.log.error(`Riclassificazione dei passaggi non riuscita: ${e instanceof Error ? e.message : String(e)}`))
      // Leggi del catalogo per il tipo dell'ente non ancora scaricate: in coda (anche dopo un aggiornamento del software).
      .then(() => this.norme.enqueueCatalog())
      .then((n) => n && this.log.log(`Catalogo leggi: ${n} leggi in coda`))
      .catch((e: unknown) => this.log.error(`Catalogo leggi non accodato: ${e instanceof Error ? e.message : String(e)}`));
  }

  onModuleDestroy(): void {
    if (this.registry.doesExist('cron', JOB)) this.registry.deleteCronJob(JOB);
    if (this.registry.doesExist('cron', REPEALS)) this.registry.deleteCronJob(REPEALS);
  }

  /** Controllo giornaliero programmato: con più istanze lo fa solo quella che prende il turno. */
  async tick(): Promise<void> {
    try {
      if (!(await this.norme.claimTurn('aggiornamento'))) return;
    } catch (e) {
      this.log.error(`Controllo Normattiva non avviato: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    await this.run();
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

  /** Controllo delle abrogazioni; gli errori restano nel log. */
  async repeals(): Promise<void> {
    try {
      if (!(await this.norme.claimTurn('abrogazioni'))) return;
      const r = await this.norme.checkRepeals();
      this.log.log(`Normattiva: ${r.controllate} leggi controllate, ${r.abrogate} abrogate`);
    } catch (e) {
      this.log.error(`Controllo delle abrogazioni non riuscito: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
