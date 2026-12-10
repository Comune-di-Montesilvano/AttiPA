# Query Tinn spesa ed entrata — piano

> Esecuzione nativa (executing-plans), review finale su modello più capace, merge automatico.

**Goal:** sei query nuove nella whitelist di tinn-gateway, con test su Firebird fittizio, e banco locale allargato.
**Spec:** `docs/superpowers/specs/2026-12-10-query-tinn-spesa-entrata-design.md`
**Test:** `SVC=tinn-gateway sh .cache/st.sh tests/test_firebird.py` (immagine dev con Firebird).

## Global Constraints

- Solo dati fittizi nei test; nessun capitolo, creditore o CIG reale nel repo.
- Segnaposto `'{NOME}'` stringa, `{NOME}` numero; mai concatenare.
- Commento in testa ≤ 5 righe: scopo, parametri, regole.
- Annullamenti: `COALESCE(x, '') <> 'A'`.

## Review Focus

- Riga d'impegno con `ANNULLATO` NULL: deve restare.
- Liquidazione annullata o mandato annullato: non conta nel liquidato/pagato.
- Reversale con `IMP_RISCOSSO` = 0: l'incassato usa `IMPORTO`.
- Residuo (`ANNO < ESERCIZIO`): marcato `R`, da liquidare = valido − liquidato dell'esercizio.
- Fornitore con apostrofo o pattern lungo: parametro, mai errore SQL non gestito.

### Task 1: schema fittizio esteso e query di spesa

**Files:** `services/tinn-gateway/queries/{impegni_capitolo,impegni_cig,fatture_fornitore,liquidazioni_capitolo}.sql`,
`services/tinn-gateway/tests/test_firebird.py`.

- [ ] Fixture `spesa_db` (su `capitoli_db`): colonne mancanti su GFIMDEN1/GFLIQUN1/GFANCON1, tabelle GFMATEN1,
  GFMARIN1, GFPNCGN1, GFRIPNC; impegno di competenza, residuo, pluriennale, uno con ANNULLATO NULL, uno annullato;
  liquidazioni (una annullata), mandati (uno annullato), fattura pagata, fattura non liquidata, nota di credito.
- [ ] Test RED: `test_impegni_capitolo_residui_e_liquidato`, `test_impegni_cig`, `test_fatture_fornitore_pagato`,
  `test_liquidazioni_capitolo_pagato`.
- [ ] Query → GREEN. Commit `feat(tinn-gateway): queries for commitments, invoices and settlements`.

### Task 2: query di entrata

**Files:** `queries/{accertamenti_capitolo,reversali_capitolo}.sql`, `tests/test_firebird.py`.

- [ ] Fixture `entrata_db`: GFACDEN1, GFRERIN1, GFRETEN1; accertamento competenza e residuo, reversale con
  IMP_RISCOSSO 0, reversale annullata.
- [ ] Test RED: `test_accertamenti_capitolo_incassato`, `test_reversali_capitolo_filtro`.
- [ ] Query → GREEN. Commit `feat(tinn-gateway): queries for revenue assessments and receipts`.

### Task 3: documentazione e verifica sul DB vero

- [ ] CLAUDE.md: elenco query e regole (incassato = IMPORTO, COALESCE).
- [ ] Ogni query eseguita sul DB del Comune (tinn-contabilita, locale): nessun errore, totali coerenti.
- [ ] Test backend e tool list invariati (`sh .cache/betest.sh`).
- [ ] Banco locale: casi nuovi in `.cache/bench`, valori attesi da query Tinn al momento della prova; misura.
- [ ] Commit `docs: Tinn queries for spending and revenue`.
