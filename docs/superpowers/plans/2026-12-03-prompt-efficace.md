# Prompt efficace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** prompt per principi, due livelli di impegno, revisione critica nel contesto a fuoco, contesto compresso, misurati su un banco locale.

**Architecture:** tutto in `AssistantService.chat()` e `assistant.prompt.ts`; banco come spec d'integrazione usa e getta copiata in `src/` solo durante la misura (sorgente in `.cache/bench/`, ignorata da git).

**Tech Stack:** NestJS, vitest, modello vLLM dell'ente.

**Spec:** `docs/superpowers/specs/2026-12-03-prompt-efficace-design.md`

## Global Constraints

- Dati reali solo nel banco locale (`.cache/`, ignorata); test del repo con dati fittizi.
- Log senza contenuto dei messaggi; niente host/porte nel repo.
- Livello deciso dal backend, nessuna proprietà nella richiesta.
- Mai compressi: messaggi dell'operatore, risultati degli strumenti, norme, documenti.
- Ogni modifica entra solo se il punteggio del banco non scende; tempo misurato solo sui casi semplici (soglia 45 s).

## Review Focus

- Revisione critica che chiama strumenti e finisce i passi: risposta mai vuota, mai la bozza scartata persa.
- Streaming: la bozza mostrata viene ritirata (`ricomincia`) prima della risposta rivista.
- Domanda semplice che a metà usa norme o due famiglie di strumenti: passa a fuoco (revisione), resta corretta.
- Compressione della storia: messaggi dell'operatore e ultima risposta dell'assistente intatti; prefisso stabile tra giri.
- Atto con documenti modificabili: modifiche fatte nei passi della bozza non duplicate dalla revisione.

---

### Task 1: Banco di prova locale e misura di partenza

**Files:** Create `.cache/bench/bench.integration.spec.ts`, `.cache/bench/run.sh` (non versionati).

- [ ] Casi: TV (semplice, primo messaggio); hardware (semplice); abbonamento con seguito «da gennaio» (storia reale ≤ 5); revisione della determina (storia reale ≤ 3, documenti in sola lettura).
- [ ] Controlli automatici per caso (correttezza: capitolo e cifre attese, niente «non risulta»/«mancata copertura», niente domande già risposte, al più 3 proposte; tempo solo sui semplici).
- [ ] Esecuzione: copia in `src/zz-bench.integration.spec.ts`, vitest nel container, rimozione; risultati in `.cache/bench/results-<etichetta>.json`.
- [ ] Misura `baseline`.

### Task 2: Livelli e revisione critica

**Files:** Modify `apps/backend/src/assistant/assistant.service.ts`; Test `assistant.service.spec.ts`, `conversations.integration.spec.ts`.

**Interfaces:** `focused({ atto, docs, followUp, tools }): boolean` (esportata); `REVIEW: ChatMessage` (istruzioni di revisione).

- [ ] Test: domanda semplice → una chiamata senza ragionamento; a fuoco → bozza, messaggio di revisione, risposta rivista (salvata); la revisione può chiamare strumenti; streaming `ricomincia` prima della rivista; revisione vuota → bozza.
- [ ] Implementazione: ragionamento a ogni passo se atto, documenti o giro successivo; alla prima risposta senza tool call nel contesto a fuoco si aggiungono bozza e `REVIEW` e il ciclo continua (con strumenti); la risposta successiva è quella finale. Sostituisce la chiamata finale con `ANSWER_NOW`.
- [ ] Suite, tsc, lint; banco `livelli`; commit.

### Task 3: Prompt per principi, telegrafico

**Files:** Modify `assistant.prompt.ts` (systemPrompt, interviewLines), descrizioni degli strumenti definiti in TS; Test `assistant.service.spec.ts`.

- [ ] Blocchi: ruolo; priorità (correttezza, poi brevità; meglio poco e giusto); come verificare (fonte diretta prima delle ricerche, mai prove in negativo, leggere prima di giudicare, dati mancanti → chiedere); formato; Tinn e norme in poche righe.
- [ ] Aggiornare i test che controllano il testo; suite; banco `prompt`; commit se il punteggio non scende.

### Task 4: Storia compressa

**Files:** Modify `assistant.service.ts` (`compressHistory(history): AssistantMessage[]`, esportata); Test `assistant.service.spec.ts`.

- [ ] Test: risposte dell'assistente tranne l'ultima senza `**`, emoji, righe separatrici di tabella, righe vuote multiple; messaggi dell'operatore e ultima risposta identici; deterministica.
- [ ] Applicata in `chat()` alla storia; suite; banco `storia`; commit se il punteggio non scende; CLAUDE.md.
