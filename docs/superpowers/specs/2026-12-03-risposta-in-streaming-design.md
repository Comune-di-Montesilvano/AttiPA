# Assistente: risposta che compare mentre si scrive

Stato: implementato il 2026-12-03 (l'utente: «proviamo a farlo»); decisioni sotto prese dal costruttore. Ultimo punto della lista di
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

## Decisioni (del costruttore, da rivedere)

1. Bozza: si mostra mentre si scrive; se viene scartata (risposta ragionata o testo prima di una tool call) arriva
   `ricomincia` e il testo riparte da capo.
2. Passi: nome dello strumento con i parametri in breve (al più 120 caratteri).
3. Niente pulsante «Interrompi» per ora.

Misura sul server dell'ente (domanda della TV): primo passo 3,8 s, primo testo 9,2 s, totale 36 s, 135 frammenti.

## Vincoli

- Log senza contenuto dei messaggi; niente host/porte nel repo.
- Proxy/Traefik davanti al backend: verificare che non bufferizzi lo stream (header `X-Accel-Buffering: no`,
  `Cache-Control: no-cache`).
