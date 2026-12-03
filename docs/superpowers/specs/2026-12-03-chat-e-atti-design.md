# Assistente: «Conversazioni» e «I tuoi atti»

## Perché

Oggi ogni conversazione parte dall'intervista (attività, documenti, modelli): per una domanda veloce
servono troppi passaggi. L'operatore vuole due ingressi distinti: una chat classica, pronta subito, e
gli atti con l'intervista attuale.

## Obiettivi

- **Conversazioni**: «Nuova» apre una casella di testo vuota; la prima domanda crea la conversazione.
  Zero passaggi prima di scrivere.
- **I tuoi atti**: invariato rispetto a oggi (intervista, documenti, revisione con approvazione).
- **Trasforma in atto**: da una chat si apre l'intervista; i messaggi restano, la conversazione passa
  in «I tuoi atti» con i documenti scelti.

## Non obiettivi

- Allegati nella chat (rinviati a un lavoro successivo).
- Riduzione del contesto mandato al modello (lavoro successivo, separato).

## Approcci considerati

- **A. Due sezioni nel menu** — scelto dall'utente: separa i due usi, la domanda veloce è immediata.
- B. Una pagina, chat prima e pulsante «Prepara un atto»: un solo elenco misto.
- C. Niente intervista, la chiede il modello: poco affidabile col modello locale e i blocchi
  (approvazione, sola lettura) richiedono comunque un gesto dell'operatore. Scartato.

## Design

- **Dati**: `conversations.tipo` `chat` | `atto` (migrazione, esistenti = `atto`); `intervista` nullable
  (null per le chat). Stesse regole per proprietario, fissate (max 20 in totale), conservazione, lucchetto.
- **API**:
  - `GET /assistant/conversazioni?tipo=chat|atto` (default: tutte).
  - `POST /assistant/conversazioni` con `{tipo: 'chat'}` oppure `{intervista}` (= atto, come oggi).
  - `POST /assistant/conversazioni/:id/atto {intervista}`: solo su una chat; la trasforma in atto,
    titolo dai documenti come oggi. Su un atto → 409.
  - Documenti (`…/documenti*`) su una chat → 409 «aggiungi documenti trasformando la chat in atto».
- **Titolo della chat** (scelta mia): i primi 60 caratteri della prima domanda, tagliati a parola;
  rinominabile come oggi.
- **Prompt**: la chat non ha strumenti `documento_*` né righe dell'intervista; resto invariato
  (Tinn, norme, fonti).
- **Frontend**: menu «Conversazioni» (`/assistente`) e «I tuoi atti» (`/atti`), stesso componente con
  la modalità. In chat «Nuova» = casella vuota; il primo invio crea la chat e manda il messaggio.
  Pulsante «Trasforma in atto» nella chat aperta → intervista → `…/atto` + caricamento documenti →
  si apre in «I tuoi atti».

## Lasciato al costruttore

Disposizione e testi minori dell'interfaccia, nomi interni, struttura dei test.
