import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { ConversationsService } from './conversations.service.js';

const JOB = 'assistente-conservazione';

/** Ogni notte alle 3:15 (Europe/Rome) cancella le conversazioni scadute. Nel log solo il numero. */
@Injectable()
export class ConversationsScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('ConversationsScheduler');

  constructor(
    private readonly registry: SchedulerRegistry,
    private readonly conversations: ConversationsService,
  ) {}

  onModuleInit(): void {
    const job = CronJob.from({ cronTime: '0 15 3 * * *', timeZone: 'Europe/Rome', onTick: () => void this.run() });
    this.registry.addCronJob(JOB, job);
    job.start();
  }

  onModuleDestroy(): void {
    if (this.registry.doesExist('cron', JOB)) this.registry.deleteCronJob(JOB);
  }

  async run(): Promise<void> {
    try {
      const n = await this.conversations.purge();
      if (n) this.log.log(`Conversazioni scadute cancellate: ${n}`);
    } catch (e) {
      this.log.error(`Cancellazione delle conversazioni scadute non riuscita: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
