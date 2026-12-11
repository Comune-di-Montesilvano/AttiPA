-- Anagrafiche di creditori, fornitori e debitori. Lo stesso soggetto può avere più codici (anagrafiche duplicate):
-- cercare per partita IVA e per parte del nome.
-- Colonne: CODICE, RAGIONE_SOCIALE, PARTITA_IVA, COD_FISCALE, CITTA, PROVINCIA.
SELECT CODICE, RAGIONE_SOC AS RAGIONE_SOCIALE, PARTITA_IVA, COD_FISCALE, CITTA, PROVINCIA FROM GFANCON1
