import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { SendMessageDto } from './chat.dto.js';

const valid = (body: object) => validateSync(plainToInstance(SendMessageDto, body), { whitelist: true, forbidNonWhitelisted: true }).length === 0;

describe('SendMessageDto', () => {
  it('testo da 1 a 8000 caratteri, nient\'altro', () => {
    expect(valid({ testo: 'ciao' })).toBe(true);
    expect(valid({ testo: '' })).toBe(false);
    expect(valid({ testo: 'x'.repeat(8001) })).toBe(false);
    expect(valid({ testo: 'x', ruolo: 'system' })).toBe(false);
    expect(valid({})).toBe(false);
  });
  it('ragiona facoltativo, solo booleano', () => {
    expect(valid({ testo: 'x', ragiona: true })).toBe(true);
    expect(valid({ testo: 'x', ragiona: false })).toBe(true);
    expect(valid({ testo: 'x', ragiona: 'si' })).toBe(false);
  });
});
