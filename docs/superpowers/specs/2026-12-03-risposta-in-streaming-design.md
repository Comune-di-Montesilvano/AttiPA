# Assistente: risposta che compare mentre si scrive (BOZZA, da completare)

Stato: bozza del 2026-12-03, da discutere con l'utente prima del piano. Ultimo punto della lista di
ottimizzazioni (#41, #42).

## Perché

Anche a 17–34 s (domanda della TV dopo #42) l'operatore vede solo «L'assistente sta lavorando…» fino alla fine.
Il tempo totale non cambia, ma vedere subito i passi e le prime parole cambia la percezione.

## Cosa esiste oggi

- Il provider legge già la risposta del modello in streaming SSE (`openai-compatible.provider.ts`, `readStream`),
  ma restituisce solo il messaggio completo.
- `POST /assistant/conversazioni/:id/messaggi` risponde con il messaggio salvato a fine giro; lucchetto
  `in_corso_dal` (un invio alla volta).
- Frontend: `sendMessage` con `fetch` e JSON; stato `busy` e messaggio in attesa.

## Proposta (da confermare)

- Nuova rotta in streaming (SSE su `POST`, letta con `fetch` + `ReadableStream`, non `EventSource` che non
  fa POST né header di autenticazione). Eventi:
  - `passo` {strumento, parametri leggibili} all'avvio di ogni strumento («Cerco capitoli: TELEVIS|ATTREZZ»);
  - `testo` {delta} mentre il modello scrive la risposta finale;
  - `fine` {messaggio salvato} come oggi;
  - `errore` {messaggio}.
- Provider: `chatStream(req, onDelta)` che inoltra i frammenti di `content`; i passi con tool call non mostrano testo.
- Problema da risolvere: con la regola del ragionamento la prima risposta è una **bozza** che può essere scartata
  (chiamata finale ragionata). Opzioni: mostrare in streaming solo la chiamata finale; oppure mostrare la bozza e
  sostituirla. Da decidere.
- Il messaggio si salva come oggi a fine giro; se il client si scollega il giro continua e la risposta resta salvata.
- La rotta JSON attuale resta (MCP, test, client vecchi).

## Domande per l'utente

1. Bozza scartata: meglio non mostrarla (attesa più lunga negli atti) o mostrarla e poi sostituirla?
2. Passi visibili: basta il nome leggibile dello strumento, o anche i parametri (es. le parole cercate)?
3. Pulsante «Interrompi» durante la risposta: serve ora?

## Vincoli

- Log senza contenuto dei messaggi; niente host/porte nel repo.
- Proxy/Traefik davanti al backend: verificare che non bufferizzi lo stream (header `X-Accel-Buffering: no`,
  `Cache-Control: no-cache`).
