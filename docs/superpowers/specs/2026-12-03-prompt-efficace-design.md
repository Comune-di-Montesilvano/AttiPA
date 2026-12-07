# Assistente: prompt efficace, revisione critica, contesto compresso

## Perché

Il prompt è cresciuto per toppe: una regola nuova per ogni errore visto (domanda della TV, risposta ripetuta,
capitolo dato per inesistente). Ogni toppa funziona sul suo caso, ma manca un ordine di priorità e manca un modo
per sapere se una modifica migliora un caso e ne peggiora un altro. L'utente vuole un prompt che funzioni bene in
generale, non una lista di eccezioni.

## Priorità (dell'utente)

1. **Correttezza** prima di tutto. Quello che l'assistente afferma va messo in discussione e rivisto.
2. **Velocità**: conta solo per le domande semplici, che devono avere risposta rapida. Man mano che la
   conversazione si concentra su un obiettivo e il contesto è a fuoco, si passa al ragionamento: lì il tempo non
   conta (limiti dell'hardware noti).
3. **Completezza** contenuta: meglio poco e giusto che tanto.

## Obiettivi

- Prompt di sistema riscritto per principi (ruolo, priorità, come verificare, formato, strumenti), non per casi.
- Due livelli di impegno: domanda semplice veloce; contesto a fuoco con ragionamento e revisione critica.
- Revisione critica delle affermazioni prima di rispondere, nel contesto a fuoco.
- Contesto compresso in stile telegrafico (caveman) dove non altera le fonti.
- Banco di prova locale per misurare ogni modifica.

## Non obiettivi

- Banco definitivo: questi test sono preliminari. Quando l'utente imposterà il contesto completo dell'ente, il banco
  vero si costruirà dalla cronologia delle conversazioni di tinn-contabilita (benchmark reali già risolti).
- Ridurre i tempi del contesto a fuoco.

## Anti-obiettivi

- Risposte lente a domande semplici.
- Revisione che «conferma» senza controllare, o che allunga la risposta.
- Compressione che cambia il senso di fonti, cifre o richieste dell'operatore.

## Approcci per la revisione critica

- **A (scelto dall'utente)**: chiamata di revisione separata dopo la bozza. Il modello elenca le affermazioni della
  bozza (cifre, capitoli, norme, conclusioni), le verifica una per una sui risultati degli strumenti, può chiamare
  strumenti per verificare, poi riscrive togliendo o correggendo ciò che non è sostenuto. Sostituisce la chiamata
  finale ragionata attuale.
- B: solo una regola nel prompt durante il ragionamento. Scartato: un modello che si rilegge nello stesso passaggio
  tende a confermarsi (caso del 10565/0: aveva i dati e non se n'è accorto).

## Design

- **Livelli** (decisi dal backend, mai dall'operatore):
  - *semplice*: primo messaggio, nessun atto, al più una famiglia di strumenti → niente ragionamento, niente
    revisione;
  - *a fuoco*: giri successivi, atti, documenti, norme/fonti o più famiglie di strumenti → ragionamento a ogni passo
    e revisione critica.
- **Revisione critica**: dopo la bozza, messaggio di revisione con le istruzioni (elencare le affermazioni,
  verificarle sui risultati, chiamare strumenti se serve, riscrivere più breve se possibile). Il giro di revisione
  può fare passi con strumenti; la sua risposta finale è quella salvata. Con lo streaming: `ricomincia` prima della
  risposta rivista.
- **Compressione (caveman)**:
  - fissa: prompt di sistema e descrizioni degli strumenti scritti in italiano telegrafico;
  - sulla storia: risposte vecchie dell'assistente compresse con regole (tabelle già date ridotte, cortesie e
    ripetizioni tolte), senza chiamate al modello;
  - mai compressi: messaggi dell'operatore, risultati degli strumenti, testi delle norme e dei documenti.
- **Banco di prova** (locale, fuori dal repo: contiene dati reali): conversazioni già viste (TV, abbonamento con
  seguito «da gennaio», hardware, revisione della determina) rigiocate sul modello dell'ente in sola lettura, con
  controlli automatici sulla correttezza e una soglia di tempo solo per le domande semplici. Ogni modifica entra solo
  se il punteggio migliora o resta uguale.

## Lasciato al costruttore

Testo esatto del prompt e delle istruzioni di revisione, regole di compressione della storia, formato del banco,
soglia di tempo per le domande semplici, struttura dei test.
