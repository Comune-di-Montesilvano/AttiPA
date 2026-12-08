import { describe, expect, it, vi } from 'vitest';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { ConfigService } from '@nestjs/config';
import type { AppConfiguration } from '../config/configuration.js';
import { NormeScheduler } from './norme.scheduler.js';
import type { NormeService } from './norme.service.js';

const config = (syncHour: number) => ({ get: () => ({ syncHour }) }) as unknown as ConfigService<AppConfiguration, true>;

describe('NormeScheduler', () => {
  it('job giornaliero all\'ora configurata, fuso Europe/Rome', () => {
    const registry = new SchedulerRegistry();
    const reclassify = vi.fn().mockResolvedValue({ versions: 0, replaced: 0 });
    const s = new NormeScheduler(config(7), registry, { syncNormattiva: vi.fn(), reclassify } as unknown as NormeService);
    s.onModuleInit();
    expect(reclassify).toHaveBeenCalledTimes(1);
    const job = registry.getCronJob('norme-normattiva');
    expect(job.cronTime.source).toBe('0 0 7 * * *');
    expect(job.cronTime.timeZone).toBe('Europe/Rome');
    s.onModuleDestroy();
  });

  it('controllo settimanale delle abrogazioni la domenica alla stessa ora', () => {
    const registry = new SchedulerRegistry();
    const reclassify = vi.fn().mockResolvedValue({ versions: 0, replaced: 0 });
    const s = new NormeScheduler(config(7), registry, { syncNormattiva: vi.fn(), reclassify, enqueueCatalog: vi.fn().mockResolvedValue(0) } as unknown as NormeService);
    s.onModuleInit();
    const job = registry.getCronJob('norme-abrogazioni');
    expect(job.cronTime.source).toBe('0 30 7 * * 0');
    expect(job.cronTime.timeZone).toBe('Europe/Rome');
    s.onModuleDestroy();
    expect(registry.doesExist('cron', 'norme-abrogazioni')).toBe(false);
  });

  it('riclassificazione all\'avvio non riuscita: loggata, l\'avvio continua', async () => {
    const registry = new SchedulerRegistry();
    const reclassify = vi.fn().mockRejectedValue(new Error('db giù'));
    const s = new NormeScheduler(config(7), registry, { syncNormattiva: vi.fn(), reclassify } as unknown as NormeService);
    expect(() => s.onModuleInit()).not.toThrow();
    await Promise.resolve();
    expect(reclassify).toHaveBeenCalled();
    s.onModuleDestroy();
  });

  it('due esecuzioni insieme: una sola chiamata', async () => {
    let release!: () => void;
    const sync = vi.fn(() => new Promise<{ checked: number; updated: number; errors: never[] }>((r) => (release = () => r({ checked: 0, updated: 0, errors: [] }))));
    const s = new NormeScheduler(config(5), new SchedulerRegistry(), { syncNormattiva: sync } as unknown as NormeService);
    const a = s.run();
    const b = s.run();
    release();
    await Promise.all([a, b]);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('turno già preso da un\'altra istanza: controllo giornaliero e abrogazioni saltati', async () => {
    const sync = vi.fn().mockResolvedValue({ checked: 0, updated: 0, errors: [] });
    const checkRepeals = vi.fn().mockResolvedValue({ controllate: 0, abrogate: 0 });
    const claimTurn = vi.fn().mockResolvedValue(false);
    const s = new NormeScheduler(config(5), new SchedulerRegistry(), { syncNormattiva: sync, checkRepeals, claimTurn } as unknown as NormeService);
    await s.tick();
    await s.repeals();
    expect(claimTurn.mock.calls.map((c) => c[0])).toEqual(['aggiornamento', 'abrogazioni']);
    expect(sync).not.toHaveBeenCalled();
    expect(checkRepeals).not.toHaveBeenCalled();
    claimTurn.mockResolvedValue(true);
    await s.tick();
    await s.repeals();
    expect(sync).toHaveBeenCalledTimes(1);
    expect(checkRepeals).toHaveBeenCalledTimes(1);
  });

  it('errore del controllo: loggato, non propagato', async () => {
    const s = new NormeScheduler(config(5), new SchedulerRegistry(), { syncNormattiva: vi.fn().mockRejectedValue(new Error('giù')) } as unknown as NormeService);
    await expect(s.run()).resolves.toBeUndefined();
  });
});
