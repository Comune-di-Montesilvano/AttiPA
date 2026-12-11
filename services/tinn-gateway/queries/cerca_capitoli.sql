-- Cerca i capitoli di spesa adatti a una spesa: parole nella descrizione del capitolo o del suo conto (PdC),
-- con disponibile, impegni dell'anno e ultimo creditore (anno o anno prima; esclusi ANAC e «DIVERSI»).
-- Al più 100, per disponibile; TROVATI = capitoli trovati in tutto (se > 100, restringi la ricerca).
-- Parametri: ESERCIZIO = bilancio in corso (anno corrente); ANNO = anno della spesa (> ESERCIZIO = pluriennale); TESTO = radici separate da | (es. TELEVIS|ATTREZZ|ARRED; % = tutti;
--            solo lettere, spazi e |: vietati % _ ( ) [ ] * + ? { } ^ - che in SIMILAR TO sono operatori);
--            TITOLO (1 = spese correnti, 2 = investimenti in conto capitale, % = tutti); SETTORE (01..07, %); PDC (prefisso, es. 2.02.01.05%, % = tutti).
-- Calcoli come disponibilita_capitoli: assestato = PREV_COMP_RES + variazioni, impegnato = impegni non annullati.
-- VINCOLATO = 'S': «CAP. E», PNRR o CUP nella descrizione intera (fondi vincolati, anche oltre i 120 caratteri mostrati).
SELECT FIRST 100 X.*, X.ASSESTATO - X.IMPEGNATO AS DISPONIBILE, COUNT(*) OVER () AS TROVATI FROM (
  SELECT TRIM(B.CENTRO_RESP) AS SETT, B.TITOLO AS TIT, B.CAPITOLO || '/' || B.ARTICOLO AS CAP,
         SUBSTRING(B.DESCRIZIONE FROM 1 FOR 120) AS DESCRIZIONE, P.COD_PDC AS PDC,
         CASE WHEN UPPER(B.DESCRIZIONE) LIKE '%CAP. E%' OR UPPER(B.DESCRIZIONE) LIKE '%CAP.E%'
                OR UPPER(B.DESCRIZIONE) LIKE '%PNRR%' OR UPPER(B.DESCRIZIONE) LIKE '%CUP %'
                OR UPPER(B.DESCRIZIONE) LIKE '%CUP:%' THEN 'S' END AS VINCOLATO,
         B.PREV_COMP_RES + COALESCE((SELECT SUM(V.IMPORTO) FROM GFVASTN1 V
            WHERE V.ESERCIZIO = B.ESERCIZIO AND V.ANNO = B.ANNO AND V.TIPO = 'S'
              AND V.CAPITOLO = B.CAPITOLO AND V.ARTICOLO = B.ARTICOLO), 0) AS ASSESTATO,
         COALESCE((SELECT SUM(COALESCE(I.IMPORTO, 0) + COALESCE(I.V_VAR_P, 0) - COALESCE(I.V_VAR_N, 0)) FROM GFIMDEN1 I
            WHERE I.ESERCIZIO = B.ESERCIZIO AND I.ANNO = B.ANNO AND I.CAPITOLO = B.CAPITOLO
              AND I.ARTICOLO = B.ARTICOLO AND I.ANNULLATO IS DISTINCT FROM 'A'), 0) AS IMPEGNATO,
         (SELECT COUNT(*) FROM GFIMDEN1 I WHERE I.ESERCIZIO = B.ESERCIZIO AND I.ANNO = B.ANNO AND I.CAPITOLO = B.CAPITOLO
              AND I.ARTICOLO = B.ARTICOLO AND I.ANNULLATO IS DISTINCT FROM 'A') AS N_IMP,
         COALESCE((SELECT FIRST 1 SUBSTRING(A.RAGIONE_SOC FROM 1 FOR 40) FROM GFIMDEN1 I JOIN GFANCON1 A ON A.CODICE = I.CREDITORE
            WHERE I.ESERCIZIO = B.ESERCIZIO AND I.ANNO = B.ANNO AND I.CAPITOLO = B.CAPITOLO
              AND I.ARTICOLO = B.ARTICOLO AND I.ANNULLATO IS DISTINCT FROM 'A'
              AND UPPER(A.RAGIONE_SOC) NOT LIKE 'ANAC%' AND UPPER(A.RAGIONE_SOC) NOT LIKE 'DIVERSI%'
            ORDER BY I.ANNO_CREA DESC, I.NUMERAZIONE DESC),
         (SELECT FIRST 1 SUBSTRING(A.RAGIONE_SOC FROM 1 FOR 40) FROM GFIMDEN1 I JOIN GFANCON1 A ON A.CODICE = I.CREDITORE
            WHERE I.ESERCIZIO = B.ANNO - 1 AND I.ANNO = B.ANNO - 1 AND I.CAPITOLO = B.CAPITOLO
              AND I.ARTICOLO = B.ARTICOLO AND I.ANNULLATO IS DISTINCT FROM 'A'
              AND UPPER(A.RAGIONE_SOC) NOT LIKE 'ANAC%' AND UPPER(A.RAGIONE_SOC) NOT LIKE 'DIVERSI%'
            ORDER BY I.ANNO_CREA DESC, I.NUMERAZIONE DESC)) AS ULTIMO_CREDITORE
  FROM GFBIPRN1 B
  -- Testo ripulito: niente spazi intorno a |, niente alternative vuote (che troverebbero tutti i capitoli).
  CROSS JOIN (SELECT TRIM(BOTH '|' FROM REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
                UPPER(TRIM(CAST('{TESTO}' AS VARCHAR(200)))), ' |', '|'), ' |', '|'), '| ', '|'), '| ', '|'),
                '||', '|'), '||', '|')) AS T FROM RDB$DATABASE) Q
  LEFT JOIN GFPIANOCONTI P ON P.ESERCIZIO = B.ESERCIZIO AND P.TIPO = 'S' AND P.AC_IDPDC = B.AC_IDPDC
  WHERE B.TIPO = 'S' AND B.ESERCIZIO = {ESERCIZIO} AND B.ANNO = {ANNO}
    AND B.TITOLO LIKE '{TITOLO}' AND TRIM(B.CENTRO_RESP) LIKE '{SETTORE}' AND TRIM(COALESCE(P.COD_PDC, '')) LIKE '{PDC}'
    AND (UPPER(B.DESCRIZIONE) SIMILAR TO '%(' || Q.T || ')%' OR UPPER(COALESCE(P.DES_PDC, '')) SIMILAR TO '%(' || Q.T || ')%')
) X
WHERE X.ASSESTATO <> 0
ORDER BY X.ASSESTATO - X.IMPEGNATO DESC
