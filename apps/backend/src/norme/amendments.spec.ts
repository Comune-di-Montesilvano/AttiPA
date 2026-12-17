import { describe, expect, it } from 'vitest';
import { amendedTargets, linkedCommi, updatingCommi } from './amendments.js';
import { splitCommi } from './excerpt.js';

describe('amendedTargets', () => {
  it('riconosce un articolo sostituito', () => {
    const t =
      '1. L\'articolo 5 del decreto legislativo 7 marzo 2005, n. 82, recante «Codice dell\'amministrazione digitale», e\' sostituito dal seguente: «Art. 5 …».';
    expect(amendedTargets(t)).toEqual(['art. 5 del decreto legislativo 7 marzo 2005, n. 82']);
  });

  it('riconosce commi aggiunti, anche con il nome del codice prima degli estremi', () => {
    const t = [
      '5-ter. Al comma 5 dell\'articolo 35 del decreto legislativo 7 marzo 2005, n. 82, e\' aggiunto, in fine, il seguente periodo: "…".',
      '5-quater. All\'articolo 21 del codice del consumo, di cui al decreto legislativo 6 settembre 2005, n. 206, dopo il comma 4 e\' aggiunto il seguente: "…".',
    ].join('\n\n');
    expect(amendedTargets(t)).toEqual([
      'art. 35 del decreto legislativo 7 marzo 2005, n. 82',
      'art. 21 del decreto legislativo 6 settembre 2005, n. 206',
    ]);
  });

  it('ignora i semplici richiami ad altre norme', () => {
    const t =
      '1. Le pubbliche amministrazioni di cui all\'articolo 1, comma 2, del decreto legislativo 30 marzo 2001, n. 165, pubblicano i dati. Il comma 3 è abrogato.';
    expect(amendedTargets(t)).toEqual([]);
  });
});

describe('linkedCommi', () => {
  const art = splitCommi(
    [
      '1. È vietato il trasferimento di denaro contante pari o superiore a 3.000 euro.',
      '2. Per il servizio di rimessa di denaro la soglia è di 1.000 euro.',
      '3. Per la negoziazione a pronti la soglia è di 3.000 euro.',
      '3-ter. COMMA ABROGATO DAL D.LGS. 26 AGOSTO 2016, N. 179.',
      '3-bis. A decorrere dal 1° gennaio 2023, il predetto divieto di cui al comma 1 è riferito alla cifra di 5.000 euro.',
      '13. Le disposizioni di cui ai commi 1 e 4 non si applicano alle banche.',
      '14. Le disposizioni di cui al comma 1 dell\'articolo 3 del decreto legislativo 1° settembre 1993, n. 385 restano ferme.',
    ].join('\n\n'),
  );

  it('trova i commi che richiamano quello letto, non quelli di altri articoli', () => {
    expect(linkedCommi(art, '1').map((c) => c.comma)).toEqual(['3-bis', '13']);
  });

  it('trova i commi -bis aggiunti dopo', () => {
    expect(linkedCommi(art, '3').map((c) => c.comma)).toEqual(['3-bis']);
  });

  it('nessun collegamento: elenco vuoto', () => {
    expect(linkedCommi(art, '2')).toEqual([]);
  });
});

describe('updatingCommi', () => {
  it('trova il comma che da una data aggiorna un altro comma, non i semplici richiami', () => {
    const art = splitCommi(
      [
        '1. È vietato il trasferimento di contante pari o superiore a 3.000 euro.',
        '3. Per la negoziazione la soglia è di 3.000 euro.',
        '3-bis. A decorrere dal 1° luglio 2020 e fino al 31 dicembre 2022, il divieto di cui al comma 1 e la soglia di cui al comma 3 sono riferiti alla cifra di 2.000 euro. A decorrere dal 1° gennaio 2023, il predetto divieto di cui al comma 1 è riferito alla cifra di ((5.000 euro)).',
        '13. Le disposizioni di cui al comma 1 non si applicano alle banche.',
      ].join('\n\n'),
    );
    expect(updatingCommi(art)).toEqual([{ comma: '3-bis', aggiorna: ['1', '3'] }]);
  });
});
