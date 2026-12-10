# Query Tinn per spesa ed entrata, banco di prova

Data: 2026-12-10. Modifica piccola, approvata in chat dall'utente.

## Perché

Le domande reali fatte all'assistente contabile (cronologia di tinn-contabilita) vanno oltre le 6 query di oggi
(capitoli, disponibilità, storia, impegni per fornitore, movimenti di una proposta): impegno insufficiente per le
fatture di un fornitore, residui di un capitolo, determina da un CIG, incentivi liquidati, incassi e reversali di un
capitolo di entrata. Senza query l'assistente risponde «non ho dati» o deduce da dati vicini: contro la priorità
dell'utente, correttezza prima di tutto.

## Obiettivi

- Sei query nuove in `services/tinn-gateway/queries/`, ognuna con le regole di calcolo dentro l'SQL e un commento
  in testa breve (va al modello a ogni chiamata):
  - `impegni_capitolo` (ESERCIZIO, CAPITOLO, ARTICOLO): righe d'impegno dell'esercizio, competenza, residui e
    pluriennale (`TIPO`), con importo valido, liquidato nell'esercizio, da liquidare, creditore, CIG, determina.
  - `impegni_cig` (CIG): impegni di competenza con quel CIG, determina di settore e registro generale, liquidato.
  - `fatture_fornitore` (FORNITORE, DAL): fatture del registro con tipo documento, totale, liquidato, pagato
    (mandati non annullati), data dell'ultimo mandato, note di credito compensate.
  - `liquidazioni_capitolo` (CAPITOLO, ARTICOLO, DAL, AL): liquidazioni su impegni del capitolo con determina di
    liquidazione, creditore, pagato e mandati. Copre gli incentivi liquidati senza scrivere nel repo il capitolo
    di un ente (la query di tinn-contabilita fissa il 10290/0 del Comune).
  - `accertamenti_capitolo` (ESERCIZIO, CAPITOLO, ARTICOLO): accertamenti dell'esercizio (competenza e residui) con
    importo valido, incassato (reversali non annullate dello stesso esercizio), da incassare.
  - `reversali_capitolo` (ESERCIZIO, CAPITOLO, ARTICOLO, TESTO): righe di reversale non annullate, filtro LIKE su
    descrizione e debitore, più recenti prima.
- Banco di prova locale allargato con casi dalla cronologia reale; valori attesi calcolati a ogni prova
  interrogando Tinn, così restano validi con il backup nuovo.

## Non obiettivi

- Preimpegni: regole ancora da verificare (`CLAUDE.md` di tinn-contabilita, «Da verificare»).
- SQL libero scritto dal modello (scartato: join e regole del DB sbagliate, rischio sicurezza).
- Banco nel repo: contiene domande e dati reali, resta in `.cache/bench` (ignorato da git).

## Regole sul DB (verificate sul DB del Comune, backup 2026-12-03)

- Importo valido di impegni e accertamenti = `IMPORTO + V_VAR_P − V_VAR_N`; annullati esclusi.
- Riga d'impegno o accertamento: `ANNO = ESERCIZIO` competenza, `ANNO < ESERCIZIO` residuo (importo già al netto
  del liquidato degli esercizi precedenti), `ANNO > ESERCIZIO` pluriennale.
- Liquidato di un impegno = liquidazioni non annullate con `IM_*` = chiave dell'impegno (`IM_ESERCIZIO` = esercizio della riga).
- Pagato = `GFMARIN1.IMPORTO` dei mandati non annullati (`IMP_PAGATO` vuoto 2018–2021), join `M.ESERCIZIO = L.ESERCIZIO` + `LI_*`.
- Incassato = `GFRERIN1.IMPORTO` delle reversali non annullate: dove `IMP_RISCOSSO` è valorizzato coincide sempre
  con `IMPORTO` (0 differenze sul capitolo TARI 2023–2026), ma è spesso 0. Somma per accertamento = totale del capitolo.
- Stati di annullamento confrontati con `COALESCE(…, '') <> 'A'` (un NULL non deve escludere la riga).

## Approcci

- **A (scelto)**: query fisse con le regole nell'SQL, come le esistenti. Il modello sceglie; il dato è giusto.
- B: SQL libero del modello. Scartato (sopra).
- C: poche query generiche con molti parametri. Scartata: descrizioni lunghe e scelta dei parametri più difficile
  per il modello.

## Test

- `services/tinn-gateway/tests/test_firebird.py`: schema minimo fittizio (già esistente, esteso) e un test per query
  sui calcoli (competenza/residuo, annullati esclusi anche con NULL, pagato da mandati non annullati, incassato).
- Backend: nessuna modifica di codice: gli strumenti `tinn_<query>` nascono dalla whitelist.
