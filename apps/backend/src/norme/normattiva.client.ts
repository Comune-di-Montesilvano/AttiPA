import { Injectable, Logger } from '@nestjs/common';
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
  /** Avvisi del gateway (es. allegati non leggibili: solo il testo dell'atto). */
  avvisi?: string[];
}

/** Candidato di normattiva-gateway `POST /resolve`. */
export interface NormattivaCandidate {
  urn: string;
  /** «DECRETO LEGISLATIVO 31 marzo 2023, n. 36». */
  estremi: string;
  titolo: string;
  codiceRedaz: string;
  dataGU: string | null;
  vigente: boolean;
}

/** Atto di normattiva-gateway `POST /updated` (URN null per le denominazioni senza URN noto). */
export interface NormattivaUpdated {
  urn: string | null;
  codiceRedaz: string;
  dataUltimaModifica: string | null;
}

/** Client di normattiva-gateway: testo vigente di una legge in Markdown. */
@Injectable()
export class NormattivaClient {
  private readonly baseUrl: string;
  private readonly log = new Logger('Normattiva');

  constructor(config: ConfigService<AppConfiguration, true>) {
    this.baseUrl = config.get('normattivaGatewayUrl', { infer: true }).replace(/\/+$/, '');
  }

  /** `date` AAAA-MM-GG; assente = vigente oggi. Il gateway serializza e può attendere fino a ~2 minuti. */
  async fetch(ref: string, date?: string): Promise<NormattivaText> {
    const text = await callService<NormattivaText>(
      'normattiva-gateway',
      `${this.baseUrl}/fetch`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref, ...(date ? { date } : {}) }) },
      180_000,
    );
    if (text.avvisi?.length) this.log.warn(`Normattiva ${text.urn}: ${text.avvisi.join('; ')}`);
    return text;
  }

  /** Atti per URN, tipo/anno/numero o parole del titolo, con `vigente`. */
  resolve(q: { urn?: string; tipo?: string; anno?: number; numero?: string; titolo?: string }): Promise<{ candidati: NormattivaCandidate[] }> {
    return this.post('/resolve', q);
  }

  /** Atti modificati su Normattiva tra due date AAAA-MM-GG (al massimo 366 giorni). */
  updated(dal: string, al: string): Promise<{ atti: NormattivaUpdated[] }> {
    return this.post('/updated', { dal, al });
  }

  private post<T>(path: string, payload: unknown): Promise<T> {
    return callService('normattiva-gateway', `${this.baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, 180_000);
  }
}
