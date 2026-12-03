# Stable prefix and fewer calls — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans.

**Goal:** fewer model calls and a request prefix the server can reuse. **Spec:** `docs/superpowers/specs/2026-12-03-prefisso-stabile-design.md`

## Global Constraints
- Fictitious data in tests; logs without message or result text; no hosts/IPs in the repo.

## Review Focus
- Two quick sends while a background summary runs: no lost or overwritten summary.
- Tinn gateway down: prompt without backup date, turn still works.
- Parallel tools: result order matches call order; a failing tool does not drop the others.
- Final call with `tool_choice: "none"` but the model still returns tool calls: reply never empty.
- Atto with documents: `documento_*` calls never run concurrently.

### Task 1: prompt and context (items 2, 4, 5, 7a)
Files: `assistant.prompt.ts`, `assistant.service.ts`, `tools/tools.service.ts`, specs.
- [ ] Tests: system prompt identical for two conversations with different context; context is message 2 (`user`, «Contesto della conversazione»); backup date in the prompt when `info()` works, `tinn_info` rule when it fails; rules «al più 3 proposte» and «una sola tinn_cerca_capitoli». RED → implement `systemPrompt(today, tinnAvailable, backup: string | null)`, `ToolsService.backupDate(): Promise<string | null>` → GREEN. Commit.

### Task 2: final call keeps the tools (7b)
Files: `llm.types.ts`, `openai-compatible.provider.ts`, `assistant.service.ts`, specs.
- [ ] Tests: provider sends `tool_choice: 'none'` only when set; reasoning final call and steps-exhausted call carry the same `tools` with `toolChoice: 'none'`; tool calls returned anyway → draft/text fallback, never empty. RED → GREEN. Commit.

### Task 3: parallel tools (3)
- [ ] Tests: two Tinn calls in one step start before either ends (deferred promises) and results are pushed in call order; with a `documento_*` call in the step, calls run one after the other. RED → GREEN. Commit.

### Task 4: background summary (6)
Files: `assistant.service.ts`, `conversations.integration.spec.ts`.
- [ ] Tests: over the history budget the reply comes first (summary request after the main ones), the turn sends the whole open history, summary saved afterwards; a stale background summary (fino_a changed) does not overwrite. RED → GREEN. CLAUDE.md. Commit. Measurement (throwaway).
