# Leaner model context — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** «devo comprare una tv da 1000€, mi dai i capitoli da usare?» answered in < 60 s (today 4 min 40 s).

**Architecture:** a targeted Tinn query (`cerca_capitoli`) replaces whole-list scans; the model reasons only
when it pays (final answer of judgment turns, or turns that edit documents); tool results are capped per
result and per request.

**Tech Stack:** tinn-gateway (FastAPI, Firebird SQL), NestJS backend, React/Mantine frontend.

**Spec:** `docs/superpowers/specs/2026-12-03-contesto-modello-design.md`

## Global Constraints

- Real Tinn data never in the repo, tests or commits: fixtures fictitious. No hosts/IPs/ports in the repo.
- Same calculation rules as `disponibilita_capitoli.sql` (assestato = PREV_COMP_RES + GFVASTN1; impegnato = IMPORTO + V_VAR_P − V_VAR_N, not annulled).
- Reasoning parameter: `chat_template_kwargs: {enable_thinking: bool}` (verified on the ente's vLLM: 21 s → 4,5 s on a short question).
- `LLM_THINKING` = `auto` (default) | `off` | `server`.
- Per-result cap 6.000 chars / 40 rows; per-request tool-result budget 30.000 chars.

## Review Focus

- `TESTO` with SIMILAR TO metacharacters or empty → error returned to the model, never a gateway 500 that kills the turn.
- `LLM_THINKING=server` → no `chat_template_kwargs` in any request (servers that reject unknown fields).
- Atto with write tools: steps reason; no redundant final call.
- Budget trimming never touches results of the current step, never breaks tool_call/tool pairing.
- `ragiona` absent from old clients → same as false.

---

### Task 1: `cerca_capitoli` query + prompt

**Files:** Create `services/tinn-gateway/queries/cerca_capitoli.sql`; Modify `services/tinn-gateway/tests/test_db.py`, `apps/backend/src/assistant/assistant.prompt.ts`, `apps/backend/src/assistant/assistant.service.spec.ts`.

**Interfaces:** Produces tool `tinn_cerca_capitoli` with params ANNO (number), TESTO, TITOLO, SETTORE, PDC (strings).

- [ ] Test `test_cerca_capitoli_parametri` in test_db.py: params of `cerca_capitoli` = `{'ANNO':'number','TESTO':'string','TITOLO':'string','SETTORE':'string','PDC':'string'}`. Run gateway tests → FAIL.
- [ ] Query (tested on the real DB, 8 s with 30 rows): columns SETT, TIT, CAP, DESCRIZIONE (120), PDC, ASSESTATO, IMPEGNATO, N_IMP, ULTIMO_CREDITORE (this year, else last year, indexed path), DISPONIBILE; filter `UPPER(descr) SIMILAR TO '%(' || UPPER(CAST('{TESTO}' AS VARCHAR(200))) || ')%'` on chapter description OR `GFPIANOCONTI.DES_PDC` of the same esercizio; `ASSESTATO <> 0`; order by disponibile desc; `FIRST 30`. Short header comment (it is the tool description sent on every call): purpose, TESTO = roots separated by `|` (es. `TELEVIS|ATTREZZ|ARRED`), PDC prefix with `%`.
- [ ] Prompt rule test (unit): system prompt contains `tinn_cerca_capitoli` and «chiedi il settore». Implement rule: «Per scegliere il capitolo di una spesa usa tinn_cerca_capitoli con le radici delle parole della spesa (e il PdC se lo sai); tinn_disponibilita_capitoli solo per l'elenco di un settore. Se serve il settore e non lo sai, chiedilo prima di cercare.»
- [ ] Gateway tests, backend suite green. Commit `feat: cerca_capitoli query for choosing a chapter`.

### Task 2: reasoning on demand (backend)

**Files:** Modify `apps/backend/src/config/configuration.ts`, `apps/backend/src/llm/llm.types.ts`, `apps/backend/src/llm/llm.service.ts`, `apps/backend/src/llm/openai-compatible.provider.ts` (+ its spec), `apps/backend/src/assistant/assistant.service.ts` (+ spec), `.env.example`.

**Interfaces:**
- `ChatRequest.thinking?: boolean` — provider sends `chat_template_kwargs: {enable_thinking: thinking}` only when defined.
- `LlmService.thinking: 'auto'|'off'|'server'` (from `LLM_THINKING`, unknown value → `auto`).
- `ChatOptions.ragiona?: boolean`, `ChatOptions.atto?: boolean`.
- Exported pure `needsReasoning(o: {ragiona: boolean; atto: boolean; tools: string[]}): boolean` = ragiona || atto || any tool family in {norme, normattiva→norme, fonti} || ≥ 2 distinct families (prefix before `_`).

Behaviour in `chat()` (mode `auto`): `stepThinking` = documents offer a non-read tool (not in `documento_elenco|leggi|cerca`). Every step call sends `thinking: stepThinking`. When the model stops calling tools: if `!stepThinking && needsReasoning(...)` → drop the draft, one more call without tools and `thinking: true`; else the draft is the reply. Steps exhausted → final call `thinking: stepThinking || needsReasoning(...)`. Mode `off` → always `thinking: false`; `server` → `thinking` undefined everywhere. Title and summary calls: `false` (undefined in `server`).

- [ ] Provider test: body has `chat_template_kwargs.enable_thinking === false` with `thinking:false`; no key when undefined. FAIL → implement → PASS.
- [ ] Unit tests in assistant.service.spec: (a) plain Tinn turn: all requests `thinking:false`, no extra call; (b) `ragiona:true`: last request has no tools, `thinking:true`, reply from it; (c) norme tool used → final reasoning call; (d) tinn + fonti → reasoning; (e) write tools offered → steps `thinking:true`, no extra call; (f) mode `server` → no `thinking` key; (g) `needsReasoning` table. FAIL → implement → PASS.
- [ ] `send()` passes `atto: conv.tipo === 'atto'` and `ragiona`. Title/summary `thinking:false`.
- [ ] `.env.example`: `#LLM_THINKING=auto` with one-line comment. Suite green. Commit `feat: model reasoning only when it pays`.

### Task 3: «Ragiona» switch

**Files:** Modify `apps/backend/src/assistant/dto/chat.dto.ts` (+ spec), `assistant.controller.ts`, `assistant.service.ts` (`send(owner, id, text, now, opts?: {ragiona?: boolean})`), `conversations.integration.spec.ts`, `apps/frontend-admin/src/api.ts`, `apps/frontend-admin/src/Assistant.tsx`.

- [ ] DTO test: `{testo, ragiona: true}` valid, `{ragiona: 'si'}` invalid. FAIL → `@IsOptional() @IsBoolean() ragiona?`.
- [ ] Integration test: send with `ragiona:true` → last LLM request `thinking:true` without tools.
- [ ] Frontend: `sendMessage(id, testo, ragiona = false)` body `{testo, ragiona}`; `Switch` «Ragiona» next to Invia (both modes), reset to off after each send; busy text unchanged. Typecheck, lint, build, fe tests.
- [ ] Commit `feat: «Ragiona» switch to force reasoning`.

### Task 4: lean tool results + measurement

**Files:** Modify `apps/backend/src/tools/tinn-tools.ts` (+ spec), `apps/backend/src/assistant/assistant.service.ts` (+ spec), `CLAUDE.md`.

**Interfaces:** `MAX_ROWS_TO_MODEL = 40`, `MAX_CHARS_TO_MODEL = 6_000`; exported pure `trimToolResults(messages: ChatMessage[], keepFrom: number, budget = 30_000): ChatMessage[]` — tool messages before index `keepFrom` shortened (oldest first) to their first 800 chars + `"… [risultato accorciato: richiama lo strumento con filtri più stretti]"` until the sum of tool-message content ≤ budget; never changes count/order/ids.

- [ ] Tests: resultForModel caps at 40 rows / 6.000 chars with the partial note; trimToolResults: under budget unchanged, oldest trimmed first, current-step messages untouched, ids preserved. FAIL → implement → PASS.
- [ ] `chat()` applies `trimToolResults` before each LLM call (keepFrom = index of the current step's first tool message).
- [ ] CLAUDE.md: cerca_capitoli, LLM_THINKING, reasoning rule, caps. Suite green. Commit.
- [ ] Measurement (throwaway script, not committed): TV question on real data; record total time, steps, largest request for the PR.
