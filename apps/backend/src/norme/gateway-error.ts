import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  type HttpException,
} from '@nestjs/common';

/** Chiamata JSON a un servizio interno; errori del servizio tradotti in eccezioni HTTP. */
export async function callService<T>(service: string, url: string, init: RequestInit, timeoutMs: number): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new ServiceUnavailableException(`${service} non raggiungibile`);
  }
  if (!res.ok) {
    const detail = await res
      .json()
      .then((b: { detail?: unknown }) => (typeof b.detail === 'string' ? b.detail : ''))
      .catch(() => '');
    throw toHttpError(service, res.status, detail);
  }
  return (await res.json()) as T;
}

/** Come callService, ma il servizio risponde con un file: corpo in un Buffer. */
export async function callServiceBinary(service: string, url: string, init: RequestInit, timeoutMs: number): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new ServiceUnavailableException(`${service} non raggiungibile`);
  }
  if (!res.ok) {
    const detail = await res
      .json()
      .then((b: { detail?: unknown }) => (typeof b.detail === 'string' ? b.detail : ''))
      .catch(() => '');
    throw toHttpError(service, res.status, detail);
  }
  return Buffer.from(await res.arrayBuffer());
}

function toHttpError(service: string, status: number, detail: string): HttpException {
  // 400/413 = input non valido, 404 = atto non trovato, 422 = file o data non convertibili:
  // il messaggio del servizio arriva all'admin. Il resto è indisponibilità del servizio.
  if (status === 400 || status === 413) return new BadRequestException(detail || 'Richiesta non valida');
  if (status === 404) return new NotFoundException(detail || 'Non trovato');
  if (status === 422) return new UnprocessableEntityException(detail || 'Contenuto non elaborabile');
  return new ServiceUnavailableException(detail ? `${service}: ${detail}` : `${service}: HTTP ${status}`);
}
