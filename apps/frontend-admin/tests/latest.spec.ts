import { describe, expect, it } from 'vitest';
import { latestOnly } from '../src/latest';

describe('latestOnly', () => {
  it('scarta le risposte arrivate dopo una richiesta più recente', async () => {
    const take = latestOnly();
    let resolveOld!: (v: string) => void;
    const old = take(new Promise<string>((r) => (resolveOld = r)));
    const recent = take(Promise.resolve('16/03'));
    expect(await recent).toEqual({ stale: false, value: '16/03' });
    resolveOld('15/03');
    expect(await old).toEqual({ stale: true, value: '15/03' });
  });
});
