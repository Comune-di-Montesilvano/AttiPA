# Catalogo delle leggi e leggi a richiesta — design

Data: 2026-12-01. Parte dal gateway sulle API Open Data di Normattiva (PR #29). Le scelte marcate
**[scelta di Claude]** sono correggibili dall'utente.

## Perché

AttiPA deve poter scrivere e rivedere qualsiasi testo di un ente (determine, delibere, ordinanze, regolamenti e loro
revisioni, PEG, pareri…). Oggi le leggi si aggiungono a mano una per URN: l'assistente conosce solo quelle poche. Il
perimetro del contesto lo decide il modello, atto per atto: AttiPA deve **avere a disposizione** le leggi che servono a
un ente locale e saper **procurarsi le altre** quando una domanda esce da quel perimetro (es. parere su una materia di
un altro tipo di ente).

## Obiettivi

1. **Catalogo delle leggi** fornito con il software: atti statali **vigenti** rilevanti per gli enti locali, per tutti i
   tipi di ente (comune, provincia, città metropolitana, unione), con area e tipi d'atto in cui servono.
2. **Scaricamento automatico** delle leggi del catalogo che riguardano il tipo dell'ente, alla configurazione e quando il
   catalogo cresce con un aggiornamento del software. Nessuna spunta: l'admin vede lo stato e può scaricare anche quelle
   degli altri tipi di ente.
3. **Strumenti dell'assistente** per vedere quali leggi ci sono e per scaricarne una vigente non presente.
4. **Aggiornamento giornaliero** di tutte le leggi presenti usando «atti aggiornati tra due date», non un download per
   legge.
5. Legge abrogata: resta per le date precedenti all'abrogazione, sparisce dopo.

## Non obiettivi

- Tutto il vigente di Normattiva (~82.000 atti, di cui ~72.000 mai modificati, in gran parte atti puntuali: regi
  decreti, DPR su singoli enti, ratifiche): troppo rumore e ore di embedding per testi mai usati.
- Atti abrogati: né nel catalogo né scaricabili dall'assistente (decisione dell'utente).
- Leggi regionali (non su Normattiva: restano caricabili come file), normativa UE, circolari, prassi, giurisprudenza.
- Scelta manuale «attiva / disattiva» delle singole leggi (decisione dell'utente: decide il modello).

## Anti-obiettivi

- Una legge abrogata che continua a comparire come vigente.
- L'assistente che manda a Normattiva testo della conversazione o dati delle pratiche.
- Lo scaricamento del catalogo che blocca il gateway per ore alle richieste interattive.
- Un URN del catalogo che punta all'atto sbagliato.

## Numeri (API, 2026-12-01)

Vigenti 82.046 (72.180 senza aggiornamenti + 9.866 aggiornati), abrogati 123.092. Collezioni: 2.939 decreti
legislativi, 257 testi unici, 40 codici, 7.449 DL con leggi di conversione, 1.944 regolamenti governativi, 2.080
ministeriali. Un download per atto: 12–25 s (TUEL 12 s, codice civile 26 s). Catalogo atteso: **300–800 atti**.

## Approcci considerati

1. **Catalogo curato nel codice + scaricamento a richiesta per estremi** (scelto). Insieme di base controllato,
   allargabile dal modello quando serve.
2. Tutto il vigente con le collezioni precompilate di Normattiva: niente da curare, ma 82.000 atti, > 1 milione di
   passaggi da indicizzare, ricerca rumorosa.
3. Solo a richiesta, senza catalogo: leggero, ma la ricerca nel testo non trova ciò che non è stato ancora scaricato e
   ogni prima domanda attende ~20 s.

La ricerca di Normattiva via API ordina per data, non per pertinenza («incentivi funzioni tecniche» → 4.292 atti, i
più recenti per primi): non serve a scoprire la legge giusta. Il modello conosce gli estremi delle leggi che vuole
citare; lo strumento principale è quindi lo **scaricamento per estremi**, la ricerca per parole del **titolo** solo come
aiuto.

## Design

### Catalogo (`norme/law-catalog.ts`, dati nel codice)

Voce: `key`, `urn` (verificato con `dettaglio-atto-urn`), `titolo` breve, `estremi` (es. «D.Lgs. 18/08/2000, n.
267»), `aree` (ordinamento, contabilità e bilancio, personale, contratti pubblici, trasparenza e anticorruzione,
digitale e privacy, procedimento, tributi ed entrate, urbanistica ed edilizia, ambiente, polizia locale e
sicurezza, servizi sociali, istruzione, cultura e turismo, commercio e attività produttive, protezione civile,
mobilità e trasporti, patrimonio, società partecipate, elezioni e anagrafe), `tipiAtto` (determina, delibera,
ordinanza, decreto, regolamento, PEG/piani, parere, contratto), `enti`: per tipo di ente `base` o `—`.

Compilazione: ricerca per area sulle fonti ufficiali (Normattiva, GU, siti ministeriali), poi script che verifica
ogni URN sull'API (atto trovato, vigente, tipo/data/numero coincidenti) e fallisce se uno non torna. Un test CI
controlla la forma (URN validi, chiavi uniche, aree e tipi noti).

### Scaricamento in coda (backend)

- Tabella `law_imports` (`urn`, `origine` catalogo|assistente|admin, `stato` in coda|scaricata|errore|abrogata,
  `tentativi`, `ultimo_errore`, date). Un worker nel processo del backend scarica **una legge alla volta**; tra due
  download una richiesta interattiva (admin o assistente) passa avanti.
- All'avvio e dopo ogni aggiornamento del software: le voci del catalogo per il tipo dell'ente non ancora presenti
  vanno in coda. Errori: nuovi tentativi con attesa crescente, poi «errore» visibile all'admin.
- Pagina admin «Catalogo leggi»: per area, stato di ogni legge, avanzamento della coda, pulsanti «scarica anche gli
  altri tipi di ente», «riprova errori»; l'aggiunta per URN resta.

### Aggiornamento giornaliero

`ricerca/aggiornati` dal giorno dell'ultimo controllo (intervalli ≤ 12 mesi, ≤ 7.000 atti) → per le sole leggi presenti
nell'elenco: download e confronto sha256 come oggi. Legge risultata abrogata (dettaglio atto o classe del
provvedimento) → `abrogata_dal` sul documento: la ricerca e `norme_articolo` la escludono per le date successive.
Una volta a settimana controllo completo di sicurezza **[scelta di Claude]** (le API non dicono se «aggiornati» copre
anche le abrogazioni).

### Strumenti dell'assistente (e MCP)

- `norme_elenco {area?, tipo_atto?, testo?}` → leggi presenti: estremi, titolo, aree, vigente dal; più le voci di
  catalogo non ancora scaricate (con stato). Serve al modello per scegliere il perimetro.
- `normattiva_scarica {estremi}` → accetta URN o estremi («d.lgs. 152/2006», «legge 241/1990», «dpr 380/2001»):
  conversione in URN con la tabella dei tipi, verifica sull'API (solo vigenti), poi scaricamento con priorità e
  attesa fino a ~60 s; oltre, risponde «in coda, riprova tra poco». Origine «assistente», visibile all'admin.
- `normattiva_cerca_titolo {parole}` → atti vigenti con quelle parole nel titolo (ricerca avanzata, max 10): aiuto
  quando il modello non ricorda gli estremi.
- Ai due strumenti verso Normattiva arrivano solo estremi o parole del titolo: descrizione e validazione
  (lunghezza, caratteri) impediscono testo libero; istruzioni: mai nomi, importi o dati delle pratiche.

### Gateway

- `POST /resolve {estremi|urn}` → URN, titolo, vigente sì/no (dettaglio atto).
- `POST /search-title {parole}` → lista atti vigenti (ricerca avanzata per titolo, `classeProvvedimento` vigenti).
- `POST /updated {dal, al}` → atti aggiornati tra due date.
- Stesso lock e stessi tempi del `/fetch`.

## Vincoli

- Solo atti vigenti alla data della richiesta.
- Unico servizio che esce verso Normattiva resta il gateway; nessun dato delle pratiche nelle richieste.
- Licenza CC BY 4.0 con `NORMATTIVA_NOTICE` (già presente).
- Embedding in coda come oggi: lo scaricamento del catalogo non aspetta il modello.

## Lasciato al builder

Nomi delle tabelle e dei campi, priorità della coda, forma della pagina admin, tabella di conversione estremi → URN
(tipi atto Normattiva: `PLE` legge, `PLL` d.lgs., `PDL` d.l., `PPR` dpr, `PRD` r.d., …).

## Da decidere più avanti

- Leggi regionali: banca dati abruzzese (punto 15 del catalogo fonti).
- Atti abrogati per pareri su fatti passati (oggi esclusi per scelta dell'utente).
