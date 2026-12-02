# Intervista iniziale, conversazioni salvate e compilazione dei modelli RTF — design

Data: 2026-12-02. Segue il catalogo leggi (`2026-12-01-catalogo-leggi-design.md`, sezione «Progetto successivo»).
Decisioni dell'utente segnate **(utente)**; il resto è proposta mia, approvabile con il documento.

## Intento

Oggi la pagina Assistente è una chat vuota: l'operatore deve spiegare tutto da sé, il modello non sa che atto si
sta preparando e cerca norme e fonti alla cieca, e la conversazione si perde ricaricando la pagina. L'atto finito
va poi ricopiato a mano nel modello RTF del gestionale.

Il progetto porta tre cose:

1. **Intervista a passi** prima della chat: l'assistente parte sapendo cosa si vuole fare e su che atto, e restringe
   norme e fonti a quelle utili (contesto piccolo e mirato, anche con modelli locali).
2. **Conversazioni salvate (utente: «va salvata assolutamente»)**: un atto si prepara in più giorni.
3. **Compilazione del modello RTF dell'operatore (utente, strada B)**: il gestionale dell'ente lavora con modelli
   RTF; l'assistente restituisce lo stesso file con le parti variabili scritte, formattazione e campi del gestionale
   intatti. Il lavoro sul testo lo fa il modello di IA **(utente)**, non regole scritte per ogni modello.

## Obiettivi

- Intervista: (1) cosa vuoi fare — scrivere / revisionare / parere; (2) tipo d'atto — determina, delibera, ordinanza,
  regolamento, bando di gara, altro a testo libero; (3) hai un modello? sì → carica / no **(utente)**.
- **Più documenti per conversazione (utente)**: una conversazione è una pratica (es. un appalto: determina +
  capitolato), ogni documento con il suo tipo e il suo modello.
- Nessun archivio di modelli: i modelli sono personali, ognuno carica il suo **(utente)**.
- Formati caricabili: RTF (il caso principale), DOCX, PDF; il PDF si converte in Markdown con docgen **(utente)**.
- Uscita in RTF **(utente)**: dal modello caricato (RTF/DOCX) lo stesso file modificato; senza modello o da PDF un
  RTF nuovo semplice.
- Revisione: prima le osservazioni in chat, poi l'RTF corretto solo dopo l'approvazione dell'operatore (proposta C,
  non contestata).
- Conversazioni elencate, riapribili, solo del proprietario.
- Conservazione **(utente, C)**: cancellazione automatica dopo un periodo senza attività (default 6 mesi,
  modificabile dall'admin); l'operatore può «fissare» una conversazione per sottrarla alla cancellazione.

## Non obiettivi

- Archivio o catalogo condiviso di modelli.
- Intervista e caricamento nei client MCP esterni: restano come sono (strumenti esistenti, niente documento).
- Revisione a «modifiche tracciate» dentro l'RTF (revisioni RTF `\revised`): le modifiche si elencano in chat.
- Firma, protocollo, invio al gestionale: l'operatore scarica il file e lo importa lui.

## Anti-obiettivi (fallimento anche se funziona)

- Un RTF che non si apre o che non è un atto formalmente corretto. La fedeltà allo stile del modello è un pregio,
  non un requisito: «una determina non ha uno stile bloccante, basta un documento formalmente corretto, il resto
  sono prassi» **(utente)**. Il lettore protegge i campi RTF standard (`\field`); segnaposto scritti nel testo
  (`[CAMPO]`, `«…»`) sono testo come un altro e il modello li compila o li lascia secondo la conversazione.
- Il modello che inventa estremi, numeri o importi nel testo dell'atto (valgono le regole già nel prompt: cifre solo
  dagli strumenti, citazioni solo da fonti_vigenti / norme).
- Conversazioni o file di un operatore visibili ad altri, compreso l'admin dall'interfaccia.
- Contenuti di messaggi o file nei log.

## Vincoli

- Dati personali (bozze di atti, nomi, importi): mai nel repo, nei test, nei log; test con modelli RTF fittizi.
  Il collaudo su modelli veri dell'ente si fa solo in locale, file fuori dal repo.
- Modello di IA agnostico e spesso locale (Ollama): strumenti semplici, risposte degli strumenti entro il profilo di
  contesto esistente (`ContextProfile.maxChars`).
- Upload entro i 20 MB già accettati da docgen.
- Porte da env, niente nuovi servizi esposti.

## Approcci per la compilazione dell'RTF (scelta dell'utente: 3)

1. **RTF grezzo al modello** — scartato: codici di controllo, escape `\'e0`, tabelle font; un modello locale rompe il
   file con una graffa sbagliata e consuma il contesto.
2. **Paragrafi numerati, riscrittura con LibreOffice** — il modello lavora su paragrafi, LibreOffice (in docgen)
   applica e risalva. Scartato: LibreOffice riscrive l'intero file (tabelle font, stili, forma dei campi) e il
   gestionale potrebbe non reimportarlo uguale.
3. **Paragrafi numerati, chirurgia diretta sull'RTF** — scelto. Un lettore RTF nostro (Python, in docgen) divide il
   corpo in paragrafi con l'intervallo di byte di ciascuno; il modello vede solo testo numerato e lo modifica con tre
   strumenti; si riscrivono solo i byte dei paragrafi toccati, il resto del file resta identico byte per byte.

## Design

### Pagina Assistente

```
┌ Le mie conversazioni ─────────┐  ┌ Determina — affidamento servizio pulizia ───────────────┐
│ + Nuova                       │  │ Scrivere · Determina · modello: Det_affid.rtf  [Scarica RTF]│
│ 📌 Determina pulizie   01/12  │  │                                                          │
│    Parere TARI         28/11  │  │  Tu: ...                                                 │
│    Revisione ordinanza 20/11  │  │  Assistente: ...   ▸ Dati consultati (4) ▸ Modifiche (3) │
└───────────────────────────────┘  │  [ domanda ...                               ] [Invia]   │
                                   └──────────────────────────────────────────────────────────┘
```

- «Nuova» apre l'intervista a passi (stepper): azione → documenti → modelli.
  Passo 2: uno o più tipi (determina, delibera, ordinanza, regolamento, bando di gara, capitolato, altro a testo
  libero, ripetibile). Passo 3, per ciascun documento scelto: «Hai un modello?» Sì → carica (RTF, DOCX, PDF) / No. Con «Revisionare» diventa «Carica l'atto da
  revisionare», obbligatorio. Con «Parere» il caricamento è facoltativo («documento su cui chiedi il parere»).
- Elenco a sinistra: titolo, data ultima attività, spillo per fissare, cancellazione. Titolo iniziale da tipo d'atto
  (poi oggetto, quando l'assistente lo conosce: proposta, vedi «Lasciato al builder»).
- Ogni risposta mostra «Dati consultati» (come oggi) e «Modifiche al documento» (paragrafo, prima/dopo).
- Sopra la chat una riga per documento (tipo, nome del modello, «Scarica RTF», «Sostituisci», «Togli»), più
  «+ Documento» (tipo + modello sì/no) per aggiungerne durante la pratica.
- Revisione: dopo le osservazioni compare il pulsante «Applica le correzioni» (vedi sotto).

### Conversazioni (backend)

- Tabelle (nomi al builder): conversazione (id, proprietario = username, titolo, intervista jsonb {azione, tipo,
  tipoLibero}, fissata, riassunto, creata, ultima_attivita), messaggio (conversazione, ordine,
  ruolo user|assistant, contenuto, steps jsonb, modifiche jsonb, creato), documento (conversazione, numero d'ordine, tipo d'atto, azione, revisione_approvata, nome file,
  formato, originale bytea, mappa dei paragrafi, registro delle modifiche, corrente bytea).
- API sotto `/assistant/conversazioni`: elenco, crea (risposte dell'intervista + file facoltativo, multipart),
  dettaglio, invia messaggio, fissa/sblocca, cancella, scarica RTF, approva correzioni. Tutte filtrate sul
  proprietario: la conversazione di un altro risponde 404 (anche all'admin).
- Il vecchio `POST /assistant/chat` senza stato si toglie (unico chiamante: la pagina Assistente). Inventario delle
  rotte aggiornato.
- Contesto del modello: system prompt + riga dell'intervista + riassunto dei messaggi vecchi + ultimi messaggi.
  **La soglia dipende dal modello scelto (utente)**: nuovo campo del profilo di contesto dell'admin
  (`ContextProfile`, Impostazioni assistente) — caratteri di conversazione inviati al modello — con un valore per
  preset (piccolo, medio ≈32k token, grande) e modificabile in «personalizzato». Finché la conversazione sta nella
  soglia va intera, senza riassunto; oltre, il backend chiede al modello di riassumere i messaggi più vecchi
  (riassunto salvato sulla conversazione e aggiornato a ogni superamento). Con il preset grande il riassunto
  scatta di rado. Valori esatti dei preset al builder, proporzionati a quelli esistenti. I risultati
  degli strumenti non si salvano né si rimandano (come oggi); restano gli `steps` per la pagina.
- Conservazione: job giornaliero cancella le conversazioni non fissate con ultima attività più vecchia di N mesi
  (`app_settings`, default 6, impostabile dall'admin nelle Impostazioni assistente). Cancellazione a cascata di
  messaggi e documenti.
- Log: solo username, id conversazione, strumenti usati; mai testi, nomi di file o contenuti.

### Intervista → assistente

- Le risposte entrano nel system prompt come righe fisse, es. «Pratica con 2 documenti: (1) determina da
  scrivere, modello caricato, 84 paragrafi; (2) capitolato da scrivere, senza modello (strumenti documento_*)».
  L'azione scelta al passo 1 vale per i documenti dell'intervista; «+ Documento» la richiede per il nuovo. Più una riga per tipo d'atto con le fonti tipiche da verificare
  (determina: bilancio/PEG, incarico del dirigente, regolamenti di settore; delibera: statuto, DUP…), riusando
  fonti_vigenti e norme esistenti. Testo esatto al builder.
- Prima risposta dell'assistente: le domande specifiche (oggetto, settore, importo, procedura…) **(utente,
  progetto precedente)**, senza toccare il documento finché non ha i dati.

### Documento: lettura e modifica

- Caricamento:
  - RTF → mappa dei paragrafi (docgen, nuovo endpoint).
  - DOCX → LibreOffice lo converte in RTF, poi come sopra (fedeltà del formato quella di LibreOffice: accettabile,
    il gestionale lavora in RTF).
  - PDF → Markdown (docgen esistente); nessun file da conservare: si scrive un RTF nuovo.
  - Nessun modello → RTF nuovo.
- Lettore RTF (Python, docgen, solo libreria standard):
  - salta le destinazioni non di corpo (`\fonttbl`, `\colortbl`, `\stylesheet`, `\info`, `\*\…`);
  - intestazioni e piè di pagina (`\header`, `\footer`…) restano intoccabili e non si mostrano al modello;
  - un paragrafo finisce a `\par` o, nelle tabelle, a `\cell` (ogni cella un paragrafo, la tabella non cambia
    struttura);
  - testo decodificato con `\ansicpg` (default cp1252), `\'xx`, `\uN` con `\ucN`;
  - campi (`{\field{\*\fldinst …}{\fldrslt …}}`): al modello come segnaposto protetto `⟦n⟧` con il risultato
    visibile tra parentesi, es. `⟦1: 123/2026⟧`; immagini e oggetti come `⟦img⟧`/`⟦obj⟧`.
- Strumenti per il modello (solo nelle conversazioni con documenti, solo app web); `doc` = numero del documento
  nella conversazione (1, 2…):
  - `documento_elenco()` — documenti della pratica: numero, tipo, modello, paragrafi;
  - `documento_leggi(doc, dal, al)` — paragrafi numerati, entro `maxChars` del profilo;
  - `documento_cerca(doc?, testo)` — paragrafi che contengono il testo (tutti i documenti se `doc` manca: serve a
    tenere coerenti determina e capitolato su importi, CIG, durata);
  - `documento_sostituisci(doc, n, testo)`, `documento_inserisci_dopo(doc, n, testo)`, `documento_elimina(doc, n)`.
- Regole di modifica:
  - un testo che toglie o altera un segnaposto `⟦…⟧` presente nel paragrafo è rifiutato con errore al modello;
  - il paragrafo sostituito tiene le proprietà di paragrafo e il formato del primo tratto di testo (carattere,
    dimensione); grassetto, corsivo e sottolineato si possono indicare con `**…**`, `*…*`, `__…__` (unica sintassi
    accettata);
  - il paragrafo inserito copia le proprietà del paragrafo di riferimento;
  - il testo nuovo si scrive con escape RTF (`\'xx` per cp1252, `\uN?` fuori codepage, graffe e backslash
    protetti).
- Registro delle modifiche: ogni operazione salvata (paragrafo, prima, dopo); il file corrente = originale +
  registro. «Annulla ultima modifica» dalla pagina (costa poco col registro).
- Uscita: RTF modificato. Senza originale RTF: Markdown della risposta/bozza → RTF semplice (pandoc in docgen).
- **Bozza Markdown (mia scelta)**: senza originale RTF (nessun modello, oppure PDF) il documento è una bozza Markdown
  salvata sulla conversazione, con gli stessi strumenti `documento_*` (paragrafo = blocco Markdown), lo stesso
  registro e lo stesso annulla. Con un PDF la bozza parte dal suo Markdown; senza modello parte vuota e il modello la
  scrive con `documento_inserisci_dopo(0, …)`. «Scarica RTF» converte la bozza (pandoc). Un solo modello di
  documento per l'assistente, due rappresentazioni (RTF con mappa di byte, Markdown a blocchi).
- **Più documenti per conversazione (utente)**: ognuno con registro e annulla propri; si aggiunge, sostituisce
  (registro che riparte) o toglie dalla pagina. L'azione (scrivere / revisionare / parere) è per documento: nella
  stessa pratica si può scrivere la determina e revisionare il capitolato ricevuto. Limite di documenti per
  conversazione al builder.
- Garanzia: i byte fuori dai paragrafi modificati sono identici all'originale (test di proprietà sul lettore): viene
  gratis dalla strada 3 e protegge da file rotti. Costrutti RTF non riconosciuti (`\shp`, tabelle annidate…) restano
  intoccabili come le intestazioni: il lettore copre i casi comuni, non tutto l'RTF. Collaudo finale su un modello
  vero solo in locale, se l'utente ne fornisce uno; altrimenti su RTF prodotti da Word e LibreOffice.

### Revisione (C)

- Il modello legge il documento e risponde con osservazioni numerate (errori, norme superate o abrogate, estremi
  mancanti, incoerenze). Gli strumenti di modifica **non sono disponibili** finché l'operatore non preme «Applica
  le correzioni» (flag `revisione_approvata` sul documento, controllato dal backend, non solo dal prompt).
- Dopo l'approvazione il modello applica le correzioni approvate; l'operatore può escluderne alcune scrivendolo in
  chat prima di premere il pulsante.
- **Approvazione per giro (mia scelta)**: vale per la risposta successiva al clic; un nuovo giro di osservazioni
  richiede un nuovo «Applica le correzioni». Così non si modifica mai senza un'approvazione recente.
- Revisione di un PDF: le correzioni si applicano alla bozza Markdown (sopra) e l'uscita è un RTF nuovo semplice.

### Parere

- Risposta in chat; documento facoltativo in sola lettura (strumenti di modifica assenti). «Scarica RTF» produce un
  RTF semplice dall'ultima risposta.

## Lasciato al builder

Nomi di tabelle, colonne e rotte; valori per preset della soglia di conversazione e lunghezza del riassunto; testo delle
righe di prompt per tipo d'atto; titolo automatico della conversazione; limite di conversazioni fissate per
operatore; forma esatta di stepper ed elenco (Mantine, come le altre pagine); dimensione massima della mappa dei
paragrafi.
