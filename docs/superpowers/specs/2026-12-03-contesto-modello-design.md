# Assistente: meno contesto, risposte più rapide

## Perché

Domanda reale «devo comprare una tv da 1000€, mi dai i capitoli da usare?»: **4 min 40 s**, e alla fine il
modello chiede solo il settore. Misura passo per passo (2026-12-03):

| Passo | Tempo | Cosa | Richiesta |
|---|---|---|---|
| 1 | 8 s | `tinn_info` + `disponibilita_capitoli` (correnti, disponibile ≥ 1.000) | 10.285 car. |
| 2 | 28 s | stessa query, ≥ 5.000 | 19.115 |
| 3 | 29 s | stessa query su 5 settori in parallelo | 35.626 |
| 4 | 188 s | risposta di 416 caratteri | 75.258 |

Base fissa per chiamata: prompt 2.204 car. + 11 strumenti 7.937 car. (≈ 3.000 token). Finestra del modello
262.144 token: il problema è il tempo, non lo spazio.

Cause: (1) nessuno strumento per cercare un capitolo per descrizione o piano dei conti, quindi elenchi interi;
(2) ragionamento nascosto di Qwen non controllato (passi senza testo da 28 s, 188 s per 416 caratteri);
(3) ogni passo rimanda tutti i risultati precedenti, fino a 15.000 caratteri ciascuno.

## Obiettivi

- La domanda della TV sotto **60 s**, con capitoli pertinenti o una domanda di chiarimento fatta **subito**.
- Nessuna perdita di regole (cifre solo dagli strumenti, data del backup, fondi vincolati, storia del capitolo).

## Non obiettivi

- Cambiare modello o server. Toccare l'MCP oltre a ciò che condivide con l'assistente (gli strumenti Tinn).

## Approcci (scelti dall'utente: tutti e tre)

- **A. Strumento mirato** per cercare capitoli.
- **B. Controllo del ragionamento** del modello.
- **C. Pulizia del contesto** tra un passo e l'altro.

## Design

### A. Query `cerca_capitoli` (tinn-gateway, whitelist)

- Parametri: `ANNO`, `TESTO` (parola o pattern, `%` = tutti), `TITOLO` (`1`, `2`, `%`), `SETTORE` (`01`..`07`, `%`),
  `PDC` (prefisso del piano dei conti, es. `1.03.01.02%`, `%` = tutti).
- `TESTO` cerca, senza distinzione di maiuscole, nella descrizione del capitolo **e** nella descrizione del suo
  conto (`GFPIANOCONTI.DES_PDC`, filtrato sull'esercizio).
- Colonne: settore, titolo, capitolo/articolo, descrizione (troncata a 120), codice PdC, assestato, impegnato,
  disponibile, numero di impegni dell'anno, ultimo creditore impegnato. Ordinati per disponibile decrescente,
  al più 30 righe.
- Regole di calcolo identiche a `disponibilita_capitoli.sql` (assestato, impegnato).
- Prompt: per «quale capitolo usare» prima `cerca_capitoli` con parole della spesa e/o PdC; `disponibilita_capitoli`
  solo per elenchi di un settore. Se manca un dato che restringe davvero (settore), chiederlo **prima** di cercare.

### B. Ragionamento quando serve (utente: «va scatenato quando serve», automatico + interruttore)

- Passi che scelgono gli strumenti: **senza ragionamento**.
- Risposta finale: quando il modello smette di chiamare strumenti, se serve giudizio il backend scarta la bozza e
  fa una chiamata finale **senza strumenti e con ragionamento** sui dati raccolti. Altrimenti la bozza è la risposta.
- Serve giudizio (regola automatica) se almeno una:
  - conversazione `atto` (scrivere, revisionare, parere);
  - nel giro sono stati usati strumenti di norme o fonti (`norme_*`, `normattiva_*`, `fonti_*`);
  - nel giro sono stati usati strumenti di almeno due famiglie diverse (tinn, norme, fonti, documento).
- **Interruttore «Ragiona»** accanto a «Invia»: forza la chiamata finale con ragionamento per quel messaggio
  (`POST …/messaggi {testo, ragiona?: boolean}`).
- Passi finiti (`LLM_MAX_STEPS`): la chiamata finale forzata segue la stessa regola.
- Titolo della chat e riassunto: sempre senza ragionamento.
- `LLM_THINKING` = `auto` (default, regola sopra) | `off` (mai ragionamento) | `server` (nessun parametro: decide il
  server, per server che non lo supportano). Parametro inviato: `chat_template_kwargs: {enable_thinking: bool}`
  (vLLM con Qwen3).

### C. Contesto tra i passi

- Tetto per risultato Tinn: **6.000 caratteri / 40 righe** (oggi 15.000 / 100), con la nota «restringi i parametri».
- Tetto totale dei risultati in una richiesta: **30.000 caratteri**. Oltre, i risultati dei passi più vecchi
  vengono accorciati (prime righe + nota «risultato accorciato: richiama lo strumento con filtri più stretti»);
  quelli del passo corrente restano interi.
- Norme e fonti continuano a seguire il profilo di contesto (già limitato da `maxChars`).

## Misura di accettazione

Rieseguire la domanda della TV con lo stesso script di misura (usa-e-getta, non committato): tempo totale,
passi, dimensione della richiesta più grande. Riportarli nel PR.

## Lasciato al costruttore

Nomi interni, formato esatto della nota di taglio, struttura dei test.
