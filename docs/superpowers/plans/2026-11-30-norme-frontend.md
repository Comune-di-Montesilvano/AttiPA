# Frontend norme e testo delle fonti — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** pagina Norme (leggi Normattiva, regolamenti e piani: upload, revisione bozza con anteprima, pubblicazione,
archiviazione, ricerca di prova) e caricamento/collegamento del testo dal dettaglio di una fonte.

**Architecture:** riusa le API `/norme` esistenti; unica modifica backend: `kind` facoltativo nell'upload di un
documento nuovo (`piano` per DUP/PIAO). Logica pura in `src/norme-format.ts`, testata in `tests/`.

**Tech Stack:** React 19, React Router, Mantine, `react-markdown` + `remark-gfm` (anteprima; HTML grezzo non renderizzato).

**Spec:** `docs/superpowers/specs/2026-11-29-fonti-ente-design.md` (Testo, Interfaccia),
`docs/superpowers/specs/2026-11-28-norme-regolamenti-design.md`.

## Global Constraints

- Lettura per tutti; import, revisione, pubblicazione, archiviazione, collegamento solo admin.
- `DocumentKind` `piano` per DUP, PIAO, piano strategico metropolitano (aree `bilancio`, `performance`); statuto,
  regolamenti, codice di comportamento restano `regolamento`.
- La data di vigenza di un testo collegato a una versione fonte si cambia solo dalla versione fonte (backend 409).
- Date in GG/MM/AAAA nell'interfaccia, ISO nelle API.

## Review Focus

- Bozza collegata a una versione fonte: il modulo non deve inviare `validFrom` se non cambiato (409 altrimenti).
- Upload dalla fonte senza documento: upload → PATCH `documentId` → PUT versione; un passo fallito lascia un messaggio chiaro.
- Anteprima Markdown di testi caricati: niente HTML grezzo eseguito.
- Testo molto lungo (≈1 MB): textarea e anteprima non devono bloccare la pagina a ogni tasto.
- Operatore: nessun comando di scrittura, bozze non visibili.

---

### Task 1: backend `kind` nell'upload

**Files:** `apps/backend/src/norme/dto/norme.dto.ts`, `norme.controller.ts`, `norme.service.ts`, `norme.integration.spec.ts`

- [ ] Test integrazione: upload con `kind=piano` → `kind: 'piano'`; `kind=legge` → 400; con `documentId` il tipo resta quello del documento.
- [ ] `UploadDto.kind?: 'regolamento' | 'piano'` (`@IsIn`), passato a `upload(user, file, documentId, kind)`; usato solo per documenti nuovi.
- [ ] Test verdi, commit.

### Task 2: pagina Norme

**Files:** `src/norme-format.ts`, `src/api.ts`, `src/nav.ts`, `src/App.tsx`, `src/pages/Norme.tsx`, `src/pages/NormaDettaglio.tsx`,
`src/pages/Bozza.tsx`, `src/Markdown.tsx`, `tests/norme-format.spec.ts`, `tests/nav.spec.ts`

**Interfaces (produce):**
- `KIND_LABELS: Record<DocumentKind, string>`
- `documentKindFor(f: Pick<Fonte,'area'>): 'piano' | 'regolamento'`
- `draftPatch(orig: NormaDraft, form: DraftForm): UpdateDraftBody` — solo i campi cambiati (`validFrom` assente se uguale).
- `publishBlockers(d: NormaDraft, form: DraftForm): string[]` — data mancante, modifiche non salvate.
- `publishWarnings(d: NormaDraft): string[]` — nessun articolo riconosciuto, avvisi di conversione.

- [ ] Test RED su `documentKindFor`, `draftPatch`, `publishBlockers`, `publishWarnings`, nav con `/norme`.
- [ ] Implementazione; rotte `/norme`, `/norme/:id`, `/norme/bozze/:id`.
- [ ] Verifica tsc/eslint/vitest/build e nel browser; commit.

### Task 3: testo dal dettaglio fonte

**Files:** `src/pages/FonteDettaglio.tsx`, `src/fonti-format.ts`, `tests/fonti-format.spec.ts`

**Interfaces (produce):** `linkTextDto(v: FonteVersione, documentVersionId: string | null): VersionDto` — PUT completo della versione con il solo testo cambiato.

- [ ] Test RED su `linkTextDto` (conserva tutti gli altri campi; null scollega).
- [ ] Sezione «Testo» per fonti con testo: carica file (nuovo documento con `documentKindFor`, poi PATCH `documentId`),
      collega documento esistente; per versione: collega una versione del documento non ancora usata o carica un
      nuovo testo (upload con `documentId`, poi PUT versione) e apri la bozza.
- [ ] Verifiche e browser; commit.
