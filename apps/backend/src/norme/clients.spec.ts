import { afterEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AppConfiguration } from '../config/configuration.js';
import { DocgenClient } from './docgen.client.js';
import { NormattivaClient } from './normattiva.client.js';

const config = {
  get: (k: string) => ({ docgenUrl: 'http://docgen:8000/', normattivaGatewayUrl: 'http://normattiva-gateway:8000' })[k],
} as unknown as ConfigService<AppConfiguration, true>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('DocgenClient', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('POST /markdown multipart con il file', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ markdown: '# R', warnings: ['w'] }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await new DocgenClient(config).markdown({ name: 'Regolamento.RTF', data: Buffer.from('x') });
    expect(res).toEqual({ markdown: '# R', warnings: ['w'] });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://docgen:8000/markdown');
    const file = (init.body as FormData).get('file') as File;
    expect(file.name).toBe('documento.rtf');
  });

  it('errori: 422 con dettaglio, 400/413, rete', async () => {
    const c = new DocgenClient(config);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ detail: 'PDF senza testo (scansione?)' }, 422)));
    await expect(c.markdown({ name: 'a.pdf', data: Buffer.from('x') })).rejects.toThrow(new UnprocessableEntityException('PDF senza testo (scansione?)'));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ detail: 'file troppo grande' }, 413)));
    await expect(c.markdown({ name: 'a.pdf', data: Buffer.from('x') })).rejects.toBeInstanceOf(BadRequestException);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(c.markdown({ name: 'a.pdf', data: Buffer.from('x') })).rejects.toThrow(new ServiceUnavailableException('docgen non raggiungibile'));
  });
});

describe('NormattivaClient', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('POST /fetch con ref e data', async () => {
    const body = { urn: 'u', url: 'x', title: 't', markdown: '# t', dataGU: '1', codiceRedaz: '2', dataVigenza: '20261128', sha256: 'h' };
    const fetchMock = vi.fn().mockResolvedValue(json(body));
    vi.stubGlobal('fetch', fetchMock);
    await expect(new NormattivaClient(config).fetch('u', '2025-01-01')).resolves.toEqual(body);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://normattiva-gateway:8000/fetch');
    expect(JSON.parse(init.body as string)).toEqual({ ref: 'u', date: '2025-01-01' });
  });

  it('errori mappati', async () => {
    const c = new NormattivaClient(config);
    const cases: [number, unknown][] = [
      [400, BadRequestException],
      [404, NotFoundException],
      [422, UnprocessableEntityException],
      [502, ServiceUnavailableException],
      [503, ServiceUnavailableException],
    ];
    for (const [status, type] of cases) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ detail: `d${status}` }, status)));
      const err = await c.fetch('u').catch((e: unknown) => e);
      expect(err, String(status)).toBeInstanceOf(type);
      expect((err as Error).message).toContain(`d${status}`);
    }
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(c.fetch('u')).rejects.toThrow(new ServiceUnavailableException('normattiva-gateway non raggiungibile'));
  });
});
