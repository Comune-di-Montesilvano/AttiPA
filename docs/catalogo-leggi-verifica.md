# Verifica del catalogo delle leggi

Data: 2026-12-01. Voci: 106, conformi: 106, non conformi: 0.
Controllo: URN trovato su Normattiva (`ricerca/avanzata` per tipo, data e numero), unico e vigente
(non in `classeProvvedimento` 3). Script: `apps/backend/scripts/verify-law-catalog.ts`.

## Misure sul DB di sviluppo (2026-12-01)

Ente di sviluppo: comune, 105 voci del catalogo. Download con la coda, un lavoro alla volta.

| Misura | Valore |
|---|---|
| Voci presenti | 104 su 105 |
| Leggi Normattiva presenti (con le aggiunte manuali) | 104 |
| Giro completo del catalogo | 13:46 → 15:06, circa 80 minuti (riavvio del backend a metà compreso) |
| Durata media di un download | 42 s (catalogo), 49 s (assistente) |
| Passaggi `corpo` | 13.204, in media 1.228 caratteri |
| Passaggi `allegato` | 10.217, in media 1.061 caratteri |
| Passaggi `transitorie` | 252, in media 1.212 caratteri |
| Passaggi `abrogato` | 577, in media 61 caratteri |
| Testo dei passaggi | 22 MB |

**Voce mancante.** L. 296/2006 (legge finanziaria 2007). `atto/dettaglio-atto-urn` di Normattiva risponde HTTP 500 a
ogni tentativo. Resta in `errore` e si può riprovare dalla pagina.

**Errori a raffica.** Durante il giro Normattiva ha risposto 502 per alcuni minuti: alle 14:23 e alle 14:30.
- Con il codice di allora (tentativi senza attesa) 12 leggi sono finite in `errore` in pochi secondi.
- Dopo la correzione della review, i tentativi sono distanziati di 1 e 5 minuti.
- Al riavvio le voci mancanti sono tornate in coda e sono state scaricate.

**Latenza di `norme_cerca`.** Solo full-text, via MCP, profilo medio, tre chiamate per query:

| Query | Tempi (ms) | Risultati |
|---|---|---|
| principio del risultato | 173 / 67 / 73 | 4 |
| incentivi funzioni tecniche | 31 / 36 / 34 | 4 |
| accesso civico generalizzato | 31 / 30 / 29 | 1 |
| responsabile del procedimento | 71 / 74 / 72 | 4 |
| variazioni di bilancio | 87 / 77 / 75 | 4 |

La latenza della ricerca vettoriale non è misurabile in sviluppo: `LLM_EMBED_MODEL` è assente, quindi non ci sono
embedding.

**Prova reale di `normattiva_scarica`** (MCP, coda vuota):

| Richiesta | Tempo | Esito |
|---|---|---|
| «d.lgs. 152/2006» | 17,5 s | «Già presente» |
| «d.lgs. 50/2016» | 4,3 s | «Abrogato: non scaricabile.» |
| «legge 1/2020» | 2,1 s | «Nessun atto trovato» (Normattiva non ha una legge n. 1 del 2020) |
| «norme in materia ambientale» | 2,3 s | Candidati per titolo, senza download |

- La ricerca per titolo restituisce i decreti più recenti, non i più pertinenti: l'API ordina per data.
- Con il catalogo in download (circa 45 s a legge), la stessa prova è durata 60 s e ha risposto «In coda, posizione 1».
