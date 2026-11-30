# Fonti dell'ente — design

Data: 2026-11-29. Base di ricerca: report «Fonti di contesto degli enti locali» (locale); la tabella-catalogo e i
punti aperti sono in `2026-11-29-fonti-catalogo.md`. Le scelte marcate **[scelta di Claude]** sono state prese dopo
la revisione del documento e possono essere corrette dall'utente.

## Perché

Le determine (e in seguito gli altri atti) citano nelle premesse un insieme ricorrente di fonti dell'ente: bilancio
e DUP, PEG, PIAO, decreto di nomina del firmatario, regolamenti, statuto, leggi. Oggi questi estremi si ricopiano a
mano dalla bozza precedente: l'errore tipico non è la fonte dimenticata ma **la versione sbagliata** (bilancio non
ancora approvato, PIAO del triennio superato, incarico scaduto, piano anticorruzione assorbito nel PIAO dal 2022).

AttiPA deve conservare queste fonti con la loro validità nel tempo, dire per ogni data quali sono vigenti e segnalare
cosa manca, in modo che gli atti (prima tramite l'assistente, poi con i template) citino estremi corretti alla data
dell'atto.

## Obiettivi

1. Una sola sezione admin **«Fonti dell'ente»** che comprende anche le norme (leggi Normattiva e regolamenti, già
   gestiti dal backend: questo progetto ne realizza anche l'interfaccia, ex «PR 5» della roadmap norme).
2. **Catalogo** delle fonti attese per tipo di ente, fornito con il software.
3. **Gestione a mano** di fonti, versioni e incarichi, con storicizzazione (validità dal/al).
4. **Checklist di completezza** alla data: per ogni voce del catalogo applicabile, presente / mancante / scaduta /
   non applicabile, con l'indicazione di dove trovare l'atto (ramo di Amministrazione Trasparente).
5. Strumento **`fonti_vigenti`** per l'assistente e MCP: estremi e incarichi in vigore a una data.

## Non obiettivi

- Composizione automatica delle premesse degli atti: arriva con i template degli atti (progetto successivo).
- Importazione automatica da albo o Amministrazione Trasparente: l'albo cancella dopo la pubblicazione e la
  struttura di AT varia da ente a ente; l'admin carica a mano (decisione dell'utente).
- Ruoli diversi dall'admin per modificare le fonti (decisione dell'utente: solo admin per ora; si registra chi ha
  modificato cosa).
- Lettura del PEG o dei capitoli da Tinn: i numeri contabili restano negli strumenti Tinn.
- Versioni storiche delle leggi Normattiva (già fuori dal progetto norme).

## Anti-obiettivi (sarebbe un fallimento anche se funziona)

- La checklist dice «presente» per una fonte la cui versione non copre la data richiesta.
- Il sistema sceglie in silenzio tra due versioni o due incarichi validi alla stessa data.
- Il catalogo obbliga l'ente a fonti che per il suo tipo non esistono (es. giunta in provincia, regolamento edilizio
  in provincia) senza modo di segnarle non applicabili.
- L'admin deve inserire il testo dei documenti contabili (bilancio, PEG, rendiconto): bastano gli estremi.

## Vincoli

- Stack esistente: NestJS 12 + TypeORM + Postgres 18 (schema solo da migrazioni, test di drift), React 19 + Vite.
  Dipendenze sempre all'ultima versione.
- Un'istanza AttiPA = un ente.
- Scritture solo admin (`@Roles('admin')`, inventario rotte aggiornato); lettura per tutti gli operatori.
- Nel log chi e cosa, mai contenuti.
- I nomi delle persone negli incarichi restano nel DB dell'istanza e vanno al modello solo tramite `fonti_vigenti`.
  Eccezione accettata (2026-11-30): i testi pubblicati di PIAO e DUP cercati con `norme_cerca tipo: piano` possono
  contenere nomi di dirigenti ed EQ; sono atti già pubblici dell'ente.
  **[scelta di Claude]** Nessun oscuramento: nominativi e atti di nomina di dirigenti, segretario, RPCT e titolari di
  incarichi sono già pubblici per obbligo (art. 14 D.Lgs. 33/2013 e sezione Organizzazione di AT); restano valide le
  regole generali dell'istanza (MCP spento di default, endpoint LLM solo con DPA).

## Approcci considerati

- **A. Tabella generica con campi JSON per tipo**: una sola UI guidata dal catalogo, ma vincoli e ricerche per data e
  settore deboli proprio sui dati più delicati (incarichi).
- **B. Una tabella per ciascuno dei cinque tipi di fonte**: massimo controllo, ma cinque CRUD e cinque UI, checklist
  su cinque sorgenti, duplicazione delle norme già esistenti.
- **C. Ibrido (scelto dall'utente)**: tabelle comuni `fonti` + `versioni_fonte` con gli estremi come colonne vere,
  tabella a parte `incarichi`, norme riusate dal modulo esistente, catalogo come dati nel codice.

## Design

### Dati dell'ente

- `app_settings` chiave `ente`: `{ tipo, nome, atUrl }`.
  - `tipo`: `comune` | `provincia` | `citta_metropolitana` | `unione_comuni`.
  - `atUrl`: indirizzo della home di Amministrazione Trasparente dell'ente (per i link «dove cercare»).
  - Impostato dall'admin al primo accesso alla sezione (finché manca, la sezione mostra solo questo modulo).
    Cambiare `tipo` dopo è consentito con conferma (cambia il catalogo atteso).
- Tabella `ente_dati` (storicizzata): `riferimento_al` (date), `popolazione` (int), `dipendenti` (int), `fonte` (testo
  libero, es. «ISTAT 31/12/2025», «conto annuale 2025»), `created_by`. Per una data vale la riga con
  `riferimento_al` più recente non successiva. Servono alle soglie (5.000 / 15.000 abitanti, 50 dipendenti).

### Strutture (settori)

- Tabella `strutture`: `codice`, `nome`, `valida_dal`, `valida_al` (null = in corso). Gestita dall'admin; serve agli
  incarichi («dirigente del Settore 3»). Riorganizzazione = chiusura delle vecchie e apertura delle nuove.

### Catalogo

File di dati TypeScript nel backend (`fonti/catalog.ts`), versionato col codice. Ogni voce:

| Campo | Contenuto |
|---|---|
| `key` | identificativo stabile (`bilancio_previsione`, `piao`, `regolamento_contabilita`, `incarico_dirigente`…) |
| `nome`, `area` | nome e area: programmazione e bilancio, PIAO e performance, organizzazione, incarichi, regolamenti, statuto, pubblicità |
| `validita` | `periodo` (triennio/anno: DUP, bilancio, PEG, PIAO, piano flussi di cassa) · `continua` (statuto, regolamenti, macrostruttura, codice di comportamento, SMVP) · `atto_annuale` (assestamento, riaccertamento, rendiconto, consolidato: uno per esercizio) · `atto` (variazioni, prelevamenti: zero o più) · `incarico` |
| `regole` | per tipo di ente: `obbligatorio` / `condizionato` / `facoltativo` / `non_applicabile`, con condizione opzionale su popolazione o dipendenti (`{ campo, operatore: '<' \| '<=' \| '>=' \| '>', valore }`, perché le norme usano formulazioni diverse: «fino a» 5.000 per il DUP semplificato, «inferiore a» 5.000 per il PEG) |
| `organo` | organo tipico per tipo di ente (es. bilancio: consiglio; PIAO: giunta nei comuni, decreto del presidente in provincia — inferenza da L. 56/2014, segnata `daVerificare`) |
| `scadenza` | testo e, se fissa, giorno/mese (es. rendiconto 30/4, assestamento 31/7, PIAO 31/1 o 30 gg dal bilancio) |
| `testo` | `richiesto` (statuto, regolamenti, PIAO, DUP, codice di comportamento) o `no` (documenti contabili, atti, incarichi) |
| `at` | ramo di Amministrazione Trasparente dove cercarlo secondo gli schemi ANAC vigenti (es. «Bilanci › Bilancio preventivo e consuntivo») ed eventuale nota sulle alternative |
| `citazione` | modello di citazione per le premesse (es. «deliberazione di Consiglio {organo} n. {numero} del {data} di approvazione del bilancio di previsione {periodo}») |
| `base` | riferimento normativo (es. «art. 151 e 174 TUEL») |
| `daVerificare` | note dei punti non verificati sulle fonti primarie |

Il contenuto iniziale è la tabella di `2026-11-29-fonti-catalogo.md` (circa 40 voci). Le voci segnate da verificare restano
nel catalogo con la nota visibile in UI; il builder riscontra sulle fonti primarie quelle che decidono regole della
checklist (soglie, organo) o le lascia segnate.

Il catalogo è il «previsto»; l'ente può:
- segnare una voce **non applicabile** con motivo (es. «nessun corpo di polizia locale»);
- aggiungere **fonti proprie** fuori catalogo (stessa struttura, `catalogKey` null).

### Fonti e versioni

- `fonti`: `id`, `catalog_key` (null per le fonti proprie; univoca se valorizzata, salvo le voci `atto` e
  `incarico` che non hanno una fonte per voce), `nome` (per le proprie), `area`, `validita`, `testo`, `non_applicabile_motivo`,
  `at_url` (link specifico, opzionale), `document_id` (documento del modulo norme per le fonti con testo), audit.
- `versioni_fonte`: `id`, `fonte_id`, `periodo_da` / `periodo_a` (anni, solo per `periodo` e `atto_annuale`),
  `organo`, `numero`, `registro` (`generale` / `settore` + settore), `data_atto`, `data_esecutivita`, `valida_dal`,
  `valida_al` (null = in corso), `oggetto`, `at_url`, `document_version_id` (versione del documento della fonte quando
  `testo = richiesto`), `sostituisce_id` (versione precedente), `note`, audit.
- Regole:
  - `periodo`: una versione «principale» per periodo (approvazione) più aggiornamenti (nota di aggiornamento DUP,
    modifiche PIAO) collegati con `sostituisce_id`. I trienni si sovrappongono (bilancio 2025-2027 e 2026-2028
    contengono entrambi il 2026) **[scelta di Claude]**: alla data D vale il periodo che **inizia nell'anno di D**
    (per le voci annuali, l'anno di D), e al suo interno l'ultima versione con `valida_dal` ≤ D. **Continuità**: se per l'anno di D manca il bilancio, la checklist mostra «esercizio provvisorio» e la
    fonte vigente resta quella del periodo precedente con l'avviso; il PIAO del triennio precedente resta vigente fino
    al nuovo, con avviso se oltre la scadenza.
  - `continua`: catena di versioni; `valida_al` della precedente = `valida_dal` della nuova − 1 giorno, impostato in
    automatico alla creazione della nuova. Due versioni sovrapposte → rifiuto (409).
  - `atto_annuale`: una per esercizio; `atto`: elenco libero di atti con estremi, legati a un esercizio.
- Data di effetto **[scelta di Claude]**: `valida_dal` è obbligatoria; nel modulo si propone `data_esecutivita` se
  presente, altrimenti `data_atto` (atti immediatamente eseguibili). La vigenza si calcola solo su `valida_dal`/`valida_al`.
- Testo **[scelta di Claude]**: per le fonti con `testo = richiesto` c'è **un documento del modulo norme per fonte**
  (`fonti.document_id`), e ogni versione fonte punta alla sua **versione di documento** (`versioni_fonte.document_version_id`).
  Così i trienni del PIAO o del DUP sono versioni dello stesso documento e la ricerca restituisce solo quella vigente.
  Caricamento con il flusso esistente (upload → bozza → revisione → pubblicazione); la `valid_from` della versione di
  documento è sempre uguale a `valida_dal` della versione fonte: alla pubblicazione si usa quella, e una modifica
  successiva di `valida_dal` aggiorna entrambe nella stessa transazione (con il controllo di unicità già esistente).
  Nuovo `DocumentKind` **`piano`** per PIAO e DUP (statuto e codice di comportamento restano `regolamento`);
  `norme_cerca` accetta `tipo: piano`.
- Regolamenti già caricati nel modulo norme **[scelta di Claude]**: nessuna migrazione automatica; dalla pagina della
  fonte l'admin «collega un documento esistente». La checklist conta solo i documenti collegati e mostra un avviso
  con l'elenco dei regolamenti pubblicati non collegati a nessuna fonte.

### Incarichi

- `incarichi`: `id`, `ruolo` (`dirigente`, `responsabile_servizio` (art. 109 c. 2), `eq`, `segretario`,
  `vicesegretario`, `rpct`, `rtd`, `dpo`, `datore_lavoro`, `gestore_antiriciclaggio`, `responsabile_conservazione`,
  `oiv_ndv`, `revisore`, `altro` con etichetta), `persona` (nome e cognome), `struttura_id` (opzionale),
  `interim` (bool), `atto_tipo` (decreto sindacale/presidenziale, delibera, determina), `atto_numero`, `atto_data`,
  `dal`, `al` (null = senza scadenza), `legato_al_mandato` (bool), `revocato_il`, `revocato_con`, `note`, audit.
- Vincolo: un solo incarico non interim per (`ruolo` ∈ {dirigente, responsabile_servizio}, struttura) attivo a una
  data (controllo applicativo in transazione con lock, 409 con l'incarico in conflitto).
- Data di fine mandato degli organi in `app_settings.ente.fineMandato` (opzionale), per gli incarichi legati al
  mandato. Stati e avvisi nella sezione Checklist.

### Checklist

`GET /fonti/checklist?data=` → per ogni voce del catalogo applicabile al tipo di ente e ai dati dell'ente alla data:
`stato` (`presente` | `continuita` | `mancante` | `scaduta` | `non_applicabile`), versione vigente (estremi), avvisi
(scadenza vicina o superata, voce da verificare), link «dove cercarlo» (`atUrl` + ramo).

Stati per tipo di validità **[scelta di Claude]** (D = data richiesta; voce facoltativa senza fonte = nessuna riga di
errore, solo «facoltativa, non caricata»):

| Validità | presente | continuita | scaduta | mancante |
|---|---|---|---|---|
| `periodo` | versione del periodo che inizia nell'anno di D, `valida_dal` ≤ D | manca quella dell'anno, c'è un periodo precedente: vale quello, con avviso «termine superato» se D è oltre la scadenza della voce (bilancio → «esercizio provvisorio») | — | nessuna versione per l'anno di D né precedente |
| `continua` | versione con `valida_dal` ≤ D ≤ `valida_al` (o aperta) | — | ci sono versioni ma nessuna copre D | nessuna versione |
| `atto_annuale` | atto dell'esercizio di riferimento: l'ultimo la cui scadenza è passata alla data (al 10/5/2026 il rendiconto 2025) | — | — | atto dell'esercizio di riferimento assente (avviso «termine superato il …») |
| `atto` | elenco degli atti dell'esercizio di D; mai mancante | — | — | — |
| `incarico` per struttura (dirigente, responsabile di servizio) | ogni struttura attiva a D ha un incarico attivo (anche interim) | — | — | elenco delle strutture attive scoperte |
| `incarico` unico (segretario, RPCT, RTD, DPO, …) | almeno un incarico attivo a D | — | solo incarichi scaduti o revocati | nessun incarico |

Le voci `incarico` del catalogo si collegano alla tabella incarichi tramite `ruolo` (nessuna riga in `fonti`).
Avvisi aggiuntivi sugli incarichi: scadenza entro 60 giorni, legame con un mandato concluso.

### API

- `GET/PUT /fonti/ente`, `GET/POST /fonti/ente/dati`.
- `GET /fonti/catalogo`.
- `GET /fonti`, `POST /fonti` (proprie o da catalogo), `PATCH /fonti/:id` (non applicabile, link), `DELETE /fonti/:id`
  (solo senza versioni).
- `GET /fonti/:id/versioni`, `POST /fonti/:id/versioni`, `PUT /fonti/versioni/:id`, `DELETE /fonti/versioni/:id`.
- `GET/POST/PUT/DELETE /fonti/strutture`, `GET/POST/PUT /fonti/incarichi` (revoca = PUT con `revocato_*`).
- `GET /fonti/checklist?data=`, `GET /fonti/vigenti?data=` (estremi in vigore + incarichi attivi).
- Lettura per operatori, scrittura admin.

### Strumento per l'assistente e MCP

`fonti_vigenti {data?, area?}` → fonti con versione vigente alla data (nome, estremi, citazione compilata dal modello
del catalogo, avvisi di continuità) e incarichi attivi (ruolo, persona, struttura, atto). Entro 15.000 caratteri.
Prompt: per le premesse usare solo estremi restituiti dagli strumenti; segnalare le fonti mancanti.

### Interfaccia (frontend-admin)

- Aggiunte: **React Router** (navigazione) e **Mantine** (componenti, date in italiano), ultime versioni.
- Pagine:
  - **Fonti dell'ente**: checklist alla data (default oggi) raggruppata per area, stato a colori, «dove cercarlo»,
    azione «aggiungi versione»; filtro per area; fonti proprie.
  - **Dettaglio fonte**: storia delle versioni (linea del tempo), modulo estremi; per le fonti con testo il caricamento
    del file e la revisione della bozza (riusa le API norme).
  - **Norme**: leggi Normattiva (aggiunta per riferimento, aggiornamento, archiviazione) e regolamenti (upload,
    revisione bozza Markdown con anteprima, pubblicazione con data di vigenza), ricerca di prova.
  - **Incarichi e strutture**: elenco attivi alla data, storico, avvisi di scadenza.
  - **Ente**: tipo, nome, link AT, fine mandato, dati storicizzati (popolazione, dipendenti).
- Assistente e token MCP restano pagine esistenti dentro la nuova navigazione.

## Suddivisione in PR

1. **Backend fonti**: catalogo, ente e dati, strutture, fonti/versioni, incarichi, checklist, vigenti, migrazione,
   test (unit sulle regole del catalogo e della validità, integrazione su Postgres temporaneo).
2. **Strumento `fonti_vigenti`** + `DocumentKind piano` in `norme_cerca` + prompt.
3. **Frontend**: router, Mantine, pagine Ente, Fonti, Dettaglio, Incarichi; test dei componenti con logica.
4. **Frontend norme** (ex PR 5): pagina Norme e caricamento testo dalle fonti.

Ogni PR: piano, conferma «vai», esecuzione con revisore separato a fine branch, merge automatico.

## Lasciato al builder

- Forma esatta delle rotte e dei DTO, nomi delle colonne (in inglese come nel resto dello schema, es. `sources`,
  `source_versions`, `appointments`, `org_units`, `entity_facts`: i nomi italiani qui sopra sono descrittivi).
- Composizione delle pagine e dei componenti Mantine.
- Riscontro sulle fonti primarie delle voci del catalogo che decidono regole (o loro marcatura `daVerificare`).
