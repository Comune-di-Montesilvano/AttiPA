import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfiguration } from '../config/configuration.js';
import { callService } from './gateway-error.js';

/** Estensione del file caricato (minuscola, col punto); docgen decide se è ammessa. */
export const extensionOf = (name: string): string => /\.[a-z0-9]{1,8}$/i.exec(name)?.[0].toLowerCase() ?? '';

/** Client di docgen: file caricato → Markdown (DOCX, ODT, RTF, DOC, HTML, PDF con testo). */
@Injectable()
export class DocgenClient {
  private readonly baseUrl: string;

  constructor(config: ConfigService<AppConfiguration, true>) {
    this.baseUrl = config.get('docgenUrl', { infer: true }).replace(/\/+$/, '');
  }

  async markdown(file: { name: string; data: Buffer }): Promise<{ markdown: string; warnings: string[] }> {
    const form = new FormData();
    // Nome fisso: a docgen serve solo l'estensione.
    form.append('file', new Blob([new Uint8Array(file.data)]), `documento${extensionOf(file.name)}`);
    return callService('docgen', `${this.baseUrl}/markdown`, { method: 'POST', body: form }, 120_000);
  }
}
