# Assistente: meno passi, inizio delle richieste stabile

## Perché

Dopo #41 la domanda della TV impiega ≈ 60 s: 6–7 chiamate al modello (2,5–7 s l'una) e la risposta finale
(22 s per 1.240 caratteri). Misura sul server dell'ente (2026-12-03): il server riusa l'inizio identico delle
richieste già viste (5.400 token: 2,5 s → 0,95 s; 21.800 token: 15,2 s → 1,4 s). Ogni cambio all'inizio della
richiesta fa rileggere tutto il resto.

## Obiettivi (utente: «1-6 ok», 7 «deve essere fatto in qualche modo»)

2. Data del backup Tinn nel prompt: nessuna chiamata a `tinn_info` per saperla.
3. Strumenti chiesti nello stesso passo eseguiti in parallelo (i `documento_*` restano in fila: modificano).
4. Risposte brevi: per i capitoli al più 3 proposte, una riga ciascuna, poi le domande.
5. Una sola `tinn_cerca_capitoli` con tutte le radici e i sinonimi.
6. Riassunto della storia dopo la risposta, in background; il giro che lo innesca manda la storia intera (già
   letta dal server nel giro prima).
7. Inizio stabile: prompt di sistema uguale per tutte le conversazioni del giorno (data, backup, regole); il contesto
   della conversazione (intervista, allegati, riassunto) in un messaggio a parte subito dopo. La chiamata finale
   (ragionata o a passi finiti) tiene gli strumenti con `tool_choice: "none"` invece di toglierli.

## Non obiettivi

- Risposta che compare mentre si scrive (progetto a parte, punto 1).
- Scegliere gli strumenti per domanda (cambierebbe l'inizio delle richieste: peggio).

## Approcci

- **Scelto:** inizio stabile + meno chiamate, perché il server riusa l'inizio identico delle richieste.
- Scartato: inviare solo gli strumenti pertinenti (embedding sulla domanda): risparmia ≈ 2.000 token che oggi
  costano quasi zero perché riusati, e romperebbe il riuso tra conversazioni.

## Design

- Contesto della conversazione: messaggio `user` con «Contesto della conversazione (non è una domanda): …»
  dopo il prompt di sistema (Qwen3 vuole il solo messaggio di sistema in testa).
- Data del backup: `TinnService.info()` a ogni giro (chiamata locale veloce); se manca, resta la regola su `tinn_info`.
- Riassunto in background: aggiornamento condizionato a `riassunto_fino_a` invariato (due giri ravvicinati non si
  sovrascrivono); errori solo nel log, senza testo.
- `ChatRequest.toolChoice?: 'none'` → `tool_choice` nel corpo.

## Misura di accettazione

Domanda della TV rieseguita: tempo, chiamate, richiesta più grande, nella PR.

## Lasciato al costruttore

Nomi interni, testo esatto delle regole del prompt, struttura dei test.
