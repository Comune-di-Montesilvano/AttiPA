import { describe, expect, it } from 'vitest';
import { estremiKey, parseEstremi, titleWords } from './estremi.js';
import { lawKey } from './norme.service.js';

describe('parseEstremi', () => {
  it('tipo, numero e anno nelle forme comuni', () => {
    expect(parseEstremi('d.lgs. 152/2006')).toEqual({ tipo: 'decreto.legislativo', anno: 2006, numero: '152' });
    expect(parseEstremi('D.Lgs.152/2006')).toEqual({ tipo: 'decreto.legislativo', anno: 2006, numero: '152' });
    expect(parseEstremi('dlgs 36/2023')).toEqual({ tipo: 'decreto.legislativo', anno: 2023, numero: '36' });
    expect(parseEstremi('Legge 7 agosto 1990, n. 241')).toEqual({ tipo: 'legge', anno: 1990, numero: '241' });
    expect(parseEstremi('l. 241/1990')).toEqual({ tipo: 'legge', anno: 1990, numero: '241' });
    expect(parseEstremi('legge n. 241 del 1990')).toEqual({ tipo: 'legge', anno: 1990, numero: '241' });
    expect(parseEstremi('decreto legislativo 3 aprile 2006, n. 152')).toEqual({ tipo: 'decreto.legislativo', anno: 2006, numero: '152' });
    expect(parseEstremi('d.l. 77/2021')).toEqual({ tipo: 'decreto.legge', anno: 2021, numero: '77' });
    expect(parseEstremi('decreto-legge 31 maggio 2021, n. 77')).toEqual({ tipo: 'decreto.legge', anno: 2021, numero: '77' });
    expect(parseEstremi('DPR 380/2001')).toEqual({ tipo: 'decreto.del.presidente.della.repubblica', anno: 2001, numero: '380' });
    expect(parseEstremi('d.p.r. n. 380/2001')).toEqual({ tipo: 'decreto.del.presidente.della.repubblica', anno: 2001, numero: '380' });
    expect(parseEstremi('r.d. 262/1942')).toEqual({ tipo: 'regio.decreto', anno: 1942, numero: '262' });
    expect(parseEstremi('regio decreto 16 marzo 1942, n. 262')).toEqual({ tipo: 'regio.decreto', anno: 1942, numero: '262' });
  });

  it('senza tipo: tutti gli atti con quel numero e anno', () => {
    expect(parseEstremi('152/2006')).toEqual({ tipo: null, anno: 2006, numero: '152' });
    expect(parseEstremi('n. 152 del 2006')).toEqual({ tipo: null, anno: 2006, numero: '152' });
  });

  it('URN e permalink', () => {
    expect(parseEstremi('urn:nir:stato:legge:1990-08-07;241')).toEqual({ urn: 'urn:nir:stato:legge:1990-08-07;241' });
    expect(parseEstremi('https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241!vig=')).toEqual({
      urn: 'urn:nir:stato:legge:1990-08-07;241',
    });
  });

  it('testo libero o dati di una pratica: null', () => {
    expect(parseEstremi('determina incarico Rossi 12.000 euro')).toBeNull();
    expect(parseEstremi('codice dei contratti')).toBeNull();
    expect(parseEstremi('legge 241')).toBeNull();
  });

  it('DPCM e decreti ministeriali: errore esplicito', () => {
    expect(() => parseEstremi('dpcm 159/2013')).toThrow(/DPCM/);
    expect(() => parseEstremi('d.m. 49/2018')).toThrow(/ministeriali/);
  });
});

describe('titleWords', () => {
  it('al massimo 6 parole e 80 caratteri, niente cifre né simboli', () => {
    expect(titleWords('  ordinamento   enti locali ')).toBe('ordinamento enti locali');
    expect(() => titleWords('a b c d e f g')).toThrow(/6 parole/);
    expect(() => titleWords('x'.repeat(81))).toThrow(/80 caratteri/);
    expect(() => titleWords('incarico 12.000 euro')).toThrow(/cifre/);
    expect(() => titleWords('mario.rossi@example.it')).toThrow(/cifre/);
  });
});

describe('estremiKey', () => {
  it('chiave stabile per la coda', () => {
    expect(estremiKey({ tipo: 'legge', anno: 1990, numero: '241' })).toBe('legge:1990:241');
    expect(estremiKey({ tipo: null, anno: 2006, numero: '152' })).toBe('*:2006:152');
    expect(estremiKey({ urn: 'urn:nir:stato:legge:1990-08-07;241' })).toBe('urn:nir:stato:legge:1990-08-07;241');
    expect(estremiKey({ titolo: 'enti locali' })).toBe('titolo:enti locali');
  });
});

describe('input ostile', () => {
  it('molti «!vig=» non rallentano lawKey né parseEstremi', () => {
    const evil = 'urn:nir:stato:legge:1990-08-07;241' + '!vig='.repeat(20000) + String.fromCharCode(10) + 'x';
    const t0 = Date.now();
    expect(lawKey(evil)).toBe('urn:nir:stato:legge:1990-08-07;241');
    expect(() => parseEstremi(evil)).not.toThrow();
    expect(Date.now() - t0).toBeLessThan(200);
  });
});
