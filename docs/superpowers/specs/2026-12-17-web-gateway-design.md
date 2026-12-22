# Fonti da indirizzo web — design

> **Stato: sospeso (2026-12-22).** Lavoro salvato in bozza. Il ramo contiene ancora il codice della prima
> versione (ricerca con SearXNG, `/search`), da togliere se si riprende; resta valido `/fetch` con le difese SSRF.
> Il piano `docs/superpowers/plans/2026-12-17-web-gateway.md` è quello vecchio e va riscritto.
> Alternativa senza codice: scaricare a mano PDF/pagina e caricarli con `POST /norme/upload`.
>
> Domande aperte dalla revisione del design:
> 1. Il controllo settimanale con quale versione confronta (ultima pubblicata o ultima in assoluto)? Una bozza del
>    controllo modificata dall'admin diventa «dell'admin»? Un documento importato e mai pubblicato si controlla?
> 2. Quali `kind` sono importabili? Proposta: solo `prassi`, `regolamento`, `piano` (una `legge` da URL resterebbe
>    fuori da aggiornamenti e abrogazioni Normattiva).
> 3. Legge > prassi solo nel prompt o anche come peso in `norme_cerca` (`ORIGIN_WEIGHT`/`reweigh`)?

Data: 2026-12-17. Sostituisce la versione con ricerca web (SearXNG e strumenti `web_cerca`/`web_leggi`), scartata:
da questa rete i motori bloccano le richieste automatiche o danno risultati inutili; le API ufficiali si pagano;
i motori open source con indice proprio non coprono i siti della PA; un indice nostro (YaCy) consuma risorse per
fonti che comunque andrebbero curate. Decisione dell'utente: le fonti fuori Normattiva (linee guida AgID, FAQ
pagoPA, delibere ANAC, circolari) diventano **documenti di Norme**, importati da indirizzo e ricontrollati ogni
settimana.

## Perché

Caso reale: al modello mancava il par. 5 delle Linee guida AgID pagoPA («è fatto divieto … di pubblicare in
qualsiasi modo l'IBAN di accredito») e la FAQ che lo spiega. In Norme una fonte ha versione e vigenza (prevale la
più recente), ricerca per parole e significato, citazione con estremi, nessun dato verso l'esterno durante le
risposte. Oggi però va scaricata e caricata a mano e nessuno si accorge se cambia.

## Obiettivi

- L'admin incolla l'URL di una pagina o di un PDF di un sito ammesso → bozza in Markdown da rivedere e pubblicare,
  come gli upload.
- Ogni settimana le fonti importate da indirizzo vengono riscaricate; se il testo è cambiato → bozza nuova in
  attesa (stesso segnale `draft` di oggi). L'admin pubblica con la data di vigenza.
- Il modello cita la fonte con l'indirizzo e sa che una legge prevale su linee guida e FAQ.

## Non obiettivi

- Nessuna ricerca sul web, nessuno strumento del modello che esce in rete, nessuna conferma dell'operatore.
- Nessun crawler: si importa il singolo indirizzo indicato.
- Nessuna pubblicazione automatica: l'aggiornamento crea solo bozze.

## Anti-obiettivi

- Il backend o un operatore non devono poter usare l'import per raggiungere la rete interna (SSRF).
- Una pagina cambiata solo nella grafica non deve produrre una bozza ogni settimana.

## Approcci considerati

- Ricerca autonoma (SearXNG, API a pagamento, YaCy): scartati, vedi in testa.
- **Import da indirizzo + controllo settimanale (scelto)**: riusa il gateway già scritto (download sicuro) e il
  flusso bozze di Norme.
- Solo upload manuale: nessun lavoro, ma nessun controllo degli aggiornamenti.

## Design

### web-gateway (già scritto, da ridurre)

- Resta solo `POST /fetch {url, schemi}` → `{url_finale, content_type, dati (base64), sha256}`; errori 400 sito
  non ammesso o indirizzo non valido, 413 oltre 20 MB, 415 tipo non ammesso, 502 sito non raggiungibile o HTTP ≥ 400,
  504 oltre 30 s. Regole di sicurezza invariate: solo https porta 443, nessuna credenziale nell'URL, IP risolto dal
  gateway e tutti pubblici (`is_global`, IPv4 mappati compresi), connessione all'IP verificato con SNI e certificato
  sul nome, redirect (max 5) ricontrollati, tipi HTML/XHTML/PDF/DOCX/ODT, una richiesta alla volta per host.
- Tolti: `/search`, `app/search.py`, servizio `searxng`, rete `websearch-net`, `SEARXNG_SECRET`.
- Unico servizio con uscita verso i siti oltre a normattiva-gateway; nessuno stato; log solo con l'esito.

### Siti ammessi (impostazioni)

- `app_settings['norme.importa']` `{domini: string[]}`; schema `dominio.tld` (solo quell'host) o `*.dominio.tld`
  (sottodomini e dominio stesso); rifiutati `*`, `*.<tld>`, IP, `localhost`, porte, percorsi (stesse regole del
  gateway, `normalizeWebSchema` in shared-types). Default: `*.gov.it`, `docs.italia.it`, `anticorruzione.it`,
  `gazzettaufficiale.it`, `corteconti.it`, `giustizia-amministrativa.it`.
- `GET/PUT /norme/impostazioni/importa` (PUT admin), sezione nella pagina Norme (admin).

### Import (`POST /norme/importa {url, kind, titolo?}`, admin)

- `kind`: tipi esistenti più il nuovo **`prassi`** (linee guida, FAQ, circolari, delibere di autorità: testo
  ufficiale che non è legge né regolamento dell'ente). `source` nuovo valore **`url`**.
- Gateway `/fetch` con i domini delle impostazioni → docgen `/markdown` (nome file dal tipo: `.html`, `.pdf`,
  `.docx`, `.odt`) → documento nuovo + versione bozza con `original` = byte scaricati, `source_meta {url,
  urlFinale, contentType, scaricato}`, `source_hash` = sha256 dei byte, `textHash` = sha256 del Markdown
  normalizzato (spazi). Titolo: `titolo` se dato, altrimenti dal Markdown, altrimenti l'URL.
- Stesso URL (normalizzato: minuscole sull'host, senza frammento) già presente non archiviato → 409 con l'id; se
  archiviato → ripristinato con la bozza nuova.
- Errori del gateway riportati all'admin col messaggio (400/413/415 → 422, 502/504 → 502).

### Controllo settimanale

- Domenica alle `NORME_SYNC_HOUR`:45 (dopo le abrogazioni), turno `normattiva.turno.importa` (`claimTurn`): per
  ogni documento `source = 'url'` non archiviato, in fila, un `/fetch` dell'URL originale.
- Byte con sha256 uguale all'ultima versione → nulla. Byte diversi ma `textHash` uguale (solo grafica) → nulla.
  Testo diverso → se esiste una bozza già creata dal controllo la si sostituisce, se c'è una bozza dell'admin la si
  lascia e non si crea niente; altrimenti bozza nuova. `source_meta` della bozza con `controllo: true`.
- Esito per documento in `documents.source_check` (jsonb nuovo: `{ultimo, esito: invariato|bozza|errore,
  errore?}`), mostrato nel dettaglio. Errori non bloccano gli altri documenti.
- `POST /norme/:id/controlla` (admin): stesso controllo subito per quel documento.

### Modello

- `norme_cerca`/`norme_articolo` per `source = 'url'`: avviso «Fonte: <url>, scaricata il GG/MM/AAAA; testo non
  ufficiale se diverso dall'originale pubblicato» al posto dell'avviso Normattiva; `tipo` accetta `prassi`.
- Prompt e istruzioni MCP: gerarchia — legge e regolamento dell'ente prevalgono su prassi (linee guida, FAQ,
  circolari); a pari livello la più recente.

### Frontend

- Norme: pulsante admin «Importa da indirizzo» (URL, tipo, titolo facoltativo) → apre la bozza; nel dettaglio
  indirizzo, data dell'ultimo controllo, esito, pulsante «Controlla ora»; badge «prassi»; sezione «Siti ammessi».

## Lasciato a chi costruisce

- Normalizzazione del Markdown per `textHash` (almeno spazi e righe vuote).
- Ordine e pausa tra i documenti del controllo (una alla volta basta: il gateway già limita per host).
