import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfiguration } from '../config/configuration.js';
import type { RtfEdit, RtfParagraph } from '@attipa/shared-types';
import { callService, callServiceBinary } from './gateway-error.js';

const TIMEOUT_MS = 120_000;
const fileForm = (data: Buffer, name: string): FormData => {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(data)]), name);
  return form;
};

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
    return callService('docgen', `${this.baseUrl}/markdown`, { method: 'POST', body: form }, TIMEOUT_MS);
  }

  /** Paragrafi del corpo di un RTF (422 se non è un RTF leggibile). */
  async rtfParagraphs(rtf: Buffer): Promise<RtfParagraph[]> {
    const res = await callService<{ paragrafi: RtfParagraph[] }>(
      'docgen',
      `${this.baseUrl}/rtf/paragrafi`,
      { method: 'POST', body: fileForm(rtf, 'documento.rtf') },
      TIMEOUT_MS,
    );
    return res.paragrafi;
  }

  /** Modifiche in sequenza; una modifica rifiutata → 422 con il messaggio per il modello. */
  async rtfApply(rtf: Buffer, edits: RtfEdit[]): Promise<{ rtf: Buffer; paragraphs: RtfParagraph[] }> {
    const form = fileForm(rtf, 'documento.rtf');
    form.append('modifiche', JSON.stringify(edits));
    const res = await callService<{ rtf: string; paragrafi: RtfParagraph[] }>(
      'docgen',
      `${this.baseUrl}/rtf/applica`,
      { method: 'POST', body: form },
      TIMEOUT_MS,
    );
    return { rtf: Buffer.from(res.rtf, 'base64'), paragraphs: res.paragrafi };
  }

  /** RTF semplice da Markdown (bozze senza modello RTF). */
  markdownToRtf(markdown: string): Promise<Buffer> {
    return callServiceBinary(
      'docgen',
      `${this.baseUrl}/rtf/da-markdown`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ markdown }) },
      TIMEOUT_MS,
    );
  }

  /** DOCX/ODT/DOC → RTF con LibreOffice. */
  convertToRtf(file: { name: string; data: Buffer }): Promise<Buffer> {
    return callServiceBinary(
      'docgen',
      `${this.baseUrl}/convert?target=rtf`,
      { method: 'POST', body: fileForm(file.data, `documento${extensionOf(file.name)}`) },
      TIMEOUT_MS,
    );
  }
}
