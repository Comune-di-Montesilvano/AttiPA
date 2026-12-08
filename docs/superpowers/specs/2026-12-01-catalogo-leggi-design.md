# Catalogo delle leggi e contesto delle norme per il modello — design

Data: 2026-12-01. Parte dal gateway sulle API Open Data di Normattiva (PR #29). Rivisto dopo una revisione separata
centrata su **cosa arriva nel contesto del modello**. Le scelte marcate **[scelta di Claude]** sono correggibili.

## Perché

AttiPA deve poter scrivere e rivedere qualsiasi testo di un ente (determine, delibere, ordinanze, regolamenti e loro
revisioni, bandi, PEG, pareri, lettere…). Il perimetro del contesto lo decide il modello, atto per atto. Servono due
cose: **avere a disposizione** le leggi utili a un ente locale (e potersi procurare le altre) e **non riempire il
contesto** con testo che in un caso normale nessuno guarda (es. i ~38 allegati del codice appalti in un affidamento
ordinario). Il modello può essere locale e piccolo: il contesto è la risorsa scarsa, non lo spazio su disco.

## Obiettivi

1. **Catalogo delle leggi** nel software: atti statali **vigenti** utili agli enti locali, per tutti i tipi di ente,
   con le aree di materia. Scaricati automaticamente quelli del tipo dell'ente.
2. **Contesto su richiesta**: la ricerca restituisce estratti brevi del corpo delle leggi; testo intero, allegati, norme
   transitorie e parti rare solo quando il modello li chiede. Quanto testo arriva al modello è configurabile
   dall'admin (assistente interno) e dall'utente per il proprio token MCP.
3. **Strumenti** con cui il modello sceglie il perimetro (elenco, indice di una legge, ricerca limitata a certe leggi) e
   si procura una legge vigente che manca.
4. **Aggiornamento giornaliero** solo delle leggi modificate su Normattiva; legge abrogata esclusa.

## Non obiettivi

- **Versioni passate**: sempre e solo il testo vigente oggi. Gli atti passati non si revisionano, al massimo si usano
  come base (decisione dell'utente). Il parametro `data` degli strumenti norme resta per i regolamenti dell'ente.
- Atti abrogati, leggi regionali (caricabili come file), normativa UE, circolari, giurisprudenza.
- Tutto il vigente di Normattiva (~82.000 atti, in gran parte atti puntuali).
- Scelta manuale «attiva / disattiva» delle singole leggi.
- Intervista iniziale dell'assistente: progetto successivo (vedi in fondo).

## Anti-obiettivi

- Allegati o norme transitorie che entrano nel contesto di un atto ordinario senza che il modello li abbia chiesti.
- Una legge grande che occupa tutti i risultati di una ricerca.
- Strumenti che restituiscono decine di migliaia di caratteri (limite attuale 15.000 per risposta).
- Una legge abrogata che compare come vigente; un URN del catalogo che punta all'atto sbagliato.
- Testo della conversazione o dati delle pratiche inviati a Normattiva.

## Numeri (API, 2026-12-01)

Vigenti 82.046 (72.180 mai modificati + 9.866 modificati), abrogati 123.092. Un download: 12–25 s. Catalogo atteso:
alcune centinaia di atti; **la dimensione del catalogo non pesa sul contesto**: pesa solo ciò che la ricerca restituisce.

## Approcci considerati

1. **Catalogo curato + regole di recupero + scaricamento per estremi** (scelto).
2. Tutto il vigente con le collezioni di Normattiva: niente da curare, ricerca rumorosa, ore di embedding inutili.
3. Solo a richiesta senza catalogo: la ricerca non trova ciò che non è stato scaricato.

La ricerca di Normattiva via API ordina per data, non per pertinenza: lo strumento verso Normattiva lavora per
**estremi** (il modello sa quale legge citare); se gli estremi non bastano, propone fino a 5 candidati per titolo.

## Design

### 1. Cosa arriva al modello (configurabile)

Dipende dal modello in uso (finestra di contesto), quindi è **configurabile** (decisione dell'utente):

- **Profilo di contesto**: `caratteri massimi per risposta` di uno strumento norme, `risultati` di `norme_cerca`,
  `lunghezza dell'estratto`, `massimo per legge`, `massimo «solo significato»`. Tre preimpostazioni più «personalizzato»
  **[scelta di Claude]**: *piccolo* (modelli locali ~8k token: 4.000 caratteri, 4 risultati da 500), *medio* (~32k:
  6.000, 5 da 700 — predefinito), *grande* (≥ 128k: 15.000, 8 da 1.500, il comportamento di oggi). Valori validati
  entro limiti (es. risultati 1–10, estratto 200–1.500, risposta 2.000–15.000).
- **Assistente interno**: profilo scelto dall'admin in una sezione «Assistente» delle impostazioni (`app_settings`,
  chiave `assistente.contesto`), accanto al modello configurato.
- **MCP esterno**: ogni token MCP ha un profilo proprio, scelto dall'utente quando crea il token e modificabile dopo
  (pagina Token MCP); senza scelta vale quello dell'admin. Il client esterno usa un suo modello con una sua finestra.
- Tutti gli strumenti norme leggono il profilo della chiamata (assistente o token); nessun valore fisso nel codice
  oltre ai limiti di validazione.

Con il profilo *medio*:

- `norme_cerca`: **5 risultati** di ~600–700 caratteri: estratto attorno alle parole cercate (`ts_headline`) con legge,
  articolo e comma; mai il testo intero. Riga finale «trovato anche in: Codice civile (4), D.Lgs. 152/2006 (2)» e
  «N passaggi pertinenti in allegati/transitorie: usa `includi`».
- `norme_articolo`: articolo intero se entra nel budget; altrimenti elenco dei commi con la prima riga e lettura per
  `comma` o `parte`.
- `norme_indice`: struttura di una legge (Parti/Titoli/Capi, elenco degli allegati con titolo), solo il primo livello
  senza `sezione`, < 2.000 caratteri.
- `norme_elenco`: senza filtri conteggi per area (< 1.500 caratteri); con `area` o `testo` righe «chiave | estremi |
  titolo breve», max 25, con `pagina`; voci del catalogo non scaricate solo con `anche_da_scaricare`.

### 2. Granularità e perimetro predefinito

- Ogni passaggio ha `ambito` (`corpo`, `allegato`, `transitorie`, `abrogato`) e, se in un allegato, l'etichetta
  (`II.14`). Regole uguali per tutte le leggi: titolo che inizia con «Allegato» → allegato; Parte/Titolo/Capo o rubrica
  con «disposizioni transitorie», «disposizioni finali», «abrogazioni» → transitorie; articolo il cui testo è solo
  «abrogato» o `((…))` vuoto → abrogato.
- **Ricerca predefinita: solo `corpo`** (decisione dell'utente: tutto il resto su richiesta, nessuna eccezione per
  legge). `includi: ["allegati","transitorie"]` le aggiunge; una domanda che nomina «allegato X» o «disposizioni
  transitorie» le include da sola. I passaggi `abrogato` non escono mai. Le esclusioni sono nella `WHERE` (non
  consumano i candidati); il conteggio degli esclusi pertinenti è una query full-text separata.
- Correzioni: `relevel()` emette gli allegati come `##`; in `chunks.ts` un titolo «Allegato» azzera parte e sezione;
  gli articoli si individuano per (allegato, articolo). `norme_articolo {documento, articolo, allegato?, comma?, parte?}`.

### 3. Ordinamento della ricerca

RRF come oggi × peso per legge (catalogo > scaricata dall'assistente **[scelta di Claude]**), poi **max 2 risultati per
legge**, poi i passaggi «solo significato» al massimo 2 e sopra una soglia di somiglianza. Parametro `leggi` (chiavi
o estremi) per limitare la ricerca al perimetro scelto dal modello.

### 4. Catalogo (`norme/law-catalog.ts`)

Voce: `key`, `urn`, `estremi`, `titolo` breve, `aree` (ordinamento, contabilità e bilancio, personale, contratti
pubblici, trasparenza e anticorruzione, digitale e privacy, procedimento, tributi ed entrate, urbanistica ed edilizia,
ambiente, polizia locale e sicurezza, servizi sociali, istruzione, cultura e turismo, commercio e attività produttive,
protezione civile, mobilità e trasporti, patrimonio, società partecipate, elezioni e anagrafe), `enti` (tipi di ente
per cui è di base). Niente «tipi d'atto»: non curabili in modo affidabile, la ricerca non li usa.

Regole: un decreto-legge punta al DL (Normattiva vi riporta la conversione); gli atti puramente modificativi (es.
D.Lgs. 209/2024) non sono voci. Compilazione con ricerca per area; uno script verifica ogni URN sull'API (trovato,
vigente, tipo/data/numero coincidenti) e scrive l'esito con la data in un file del repo; si esegue a mano e prima di
ogni rilascio, non in CI. La CI controlla solo la forma.

### 5. Normattiva: un'unica coda

- Tabella `law_imports` (urn, origine catalogo|assistente|admin|aggiornamento, stato, tentativi, ultimo errore). **Tutte**
  le chiamate a Normattiva passano di qui, con un solo consumatore (`FOR UPDATE SKIP LOCKED`), priorità assistente >
  admin > aggiornamento > catalogo. Attesa massima di una richiesta interattiva: il download in corso (tipico ≤ 26 s,
  massimo 150 s).
- All'avvio e dopo un aggiornamento del software: le voci del catalogo per il tipo dell'ente non presenti vanno in coda.
- Pagina admin «Catalogo leggi»: per area, stato di ogni legge e della coda, «riprova errori»; aggiunta per URN; atti
  scaricati dall'assistente evidenziati (archiviabili).

### 6. Aggiornamento

- Giornaliero: gateway `/updated` dal giorno dell'ultimo controllo riuscito con 2 giorni di sovrapposizione (≤ 12 mesi,
  ≤ 7.000 atti); si riscaricano solo le leggi presenti nell'elenco; cursore salvato a giro completo.
- Settimanale: solo controllo di stato (`/resolve`, 1–3 s per legge) per le abrogazioni. Da dove si legge
  l'abrogazione (campo del dettaglio o classe del provvedimento) va verificato su un atto abrogato noto prima di
  implementarlo. Legge abrogata → `abrogata_dal` sul documento, esclusa da ricerca e articoli.

### 7. Strumenti verso Normattiva

- `normattiva_scarica {estremi}`: URN o estremi («d.lgs. 152/2006», «legge 241/1990»). Il gateway `/resolve` cerca per
  tipo + anno + numero (la data completa non serve); più atti → candidati, nessuna scelta a caso; estremi non
  risolti → fino a 5 candidati per titolo. Solo atti vigenti. Coda con priorità, attesa fino a ~60 s, poi «in coda,
  posizione N». Dopo il download: articoli e ricerca per parole subito, per significato quando gli embedding sono pronti.
- Validazione: estremi con espressione regolare, parole del titolo ≤ 6 e ≤ 80 caratteri; descrizione e istruzioni:
  mai nomi, importi o dati delle pratiche.
- Gateway: `POST /resolve`, `POST /updated`, oltre a `/fetch`; stesso lock e stesso tempo massimo.

## Vincoli

- Solo atti vigenti oggi; licenza CC BY 4.0 con `NORMATTIVA_NOTICE`.
- Unico servizio verso Normattiva: il gateway. Embedding in coda come oggi.
- Misurare passaggi ed embedding del catalogo per il tipo dell'ente sulla macchina di destinazione prima del rilascio
  (oggi ricerca vettoriale esatta senza indice: verificarne la latenza a decine di migliaia di passaggi).

## Lasciato al builder

Nomi di tabelle e campi, pesi e soglie esatte, valori precisi delle preimpostazioni, forma delle pagine admin e
token, testo delle righe di suggerimento al modello.

## Progetto successivo: intervista iniziale dell'assistente (decisione dell'utente: misto)

Prima della chat, tre domande a passi: **cosa vuoi fare** (scrivere / revisionare / parere), **tipo d'atto**
(determina, delibera, ordinanza, regolamento, bando di gara, altro a testo libero: allegato di gara, lettera, CRE…),
**testo di partenza** (caricalo / modello già caricato / nessuno). Poi l'assistente fa le domande specifiche
(oggetto, settore, importo, procedura…) e sceglie il perimetro con gli strumenti di questo progetto. Design a parte.
