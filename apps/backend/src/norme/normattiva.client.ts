import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfiguration } from '../config/configuration.js';
import { callService } from './gateway-error.js';

/** Risposta di normattiva-gateway `POST /fetch`. */
export interface NormattivaText {
  /** URN dell'atto (per un allegato, quello dell'atto che lo approva). */
  urn: string;
  url: string;
  title: string;
  markdown: string;
  dataGU: string | null;
  codiceRedaz: string | null;
  /** AAAAMMGG. */
  dataVigenza: string | null;
  sha256: string;
}

/** Client di normattiva-gateway: testo vigente di una legge in Markdown. */
@Injectable()
export class NormattivaClient {
  private readonly baseUrl: string;

  constructor(config: ConfigService<AppConfiguration, true>) {
    this.baseUrl = config.get('normattivaGatewayUrl', { infer: true }).replace(/\/+$/, '');
  }

  /** `date` AAAA-MM-GG; assente = vigente oggi. Il gateway serializza e può attendere fino a ~2 minuti. */
  fetch(ref: string, date?: string): Promise<NormattivaText> {
    return callService(
      'normattiva-gateway',
      `${this.baseUrl}/fetch`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref, ...(date ? { date } : {}) }) },
      180_000,
    );
  }
}
