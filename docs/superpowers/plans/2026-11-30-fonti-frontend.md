# Frontend fonti dell'ente Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** frontend-admin con navigazione (React Router) e componenti Mantine; pagine Ente, Fonti dell'ente (checklist), Dettaglio fonte (versioni), Incarichi e strutture; Assistente e Token MCP dentro la nuova navigazione.

**Architecture:** `BrowserRouter` con layout `AppShell` (barra laterale). Logica pura (etichette, colori, raggruppamenti, conversione form → DTO, voci di menu per ruolo) in moduli `.ts` testati con Vitest in ambiente node, come oggi; le pagine `.tsx` restano sottili. Scrittura solo per admin: i pulsanti di modifica non compaiono agli operatori (il backend resta l'autorità, 403).

**Tech Stack:** React 19, react-router 8.5.3, @mantine/core|hooks|dates 9.8.3, dayjs 1.11.23 (locale `it`), Vite 8, Vitest 5.

**Spec:** `docs/superpowers/specs/2026-11-29-fonti-ente-design.md` (sezione «Interfaccia», PR 3).

## Global Constraints

- Ultime versioni delle dipendenze; nessuna dipendenza oltre a quelle elencate.
- Testi in italiano, date in GG/MM/AAAA nell'interfaccia, ISO verso le API.
- Lettura per operatori, scrittura admin.
- Caricamento del testo delle fonti: PR 4 (qui solo lo stato del testo collegato).
- nginx serve già `index.html` per ogni percorso (`try_files`): nessuna modifica.

## Review Focus

- Operatore (non admin): nessun pulsante di modifica; nessuna chiamata di scrittura possibile dall'interfaccia.
- Errori delle API (409 sovrapposizione, 400 validazione): messaggio del backend mostrato nel modulo, modulo non chiuso.
- Campi facoltativi vuoti nei moduli: inviati come `null`, non come stringa vuota (il backend valida le date).
- Ente non configurato: la pagina Fonti invita a impostarlo (link a Ente) invece di una lista vuota.
- Sessione scaduta durante la navigazione: si torna al login (evento esistente).

---

### Task 1: dipendenze, layout e navigazione

- Files: `apps/frontend-admin/package.json`, `pnpm-lock.yaml`, `src/main.tsx`, `src/App.tsx`, nuovo `src/nav.ts`, nuovo `src/Layout.tsx`, `src/Home.tsx`; test `tests/nav.spec.ts`.
- Produces: `navItems(role: OperatorRole): {path, label}[]` (Home, Assistente, Fonti dell'ente, Incarichi e strutture, Ente, Token MCP; Ente visibile a tutti, modifiche solo admin).
- [ ] Test `navItems`: percorsi e ordine; RED, implementazione, GREEN; commit.

### Task 2: API e logica delle fonti

- Files: `src/api.ts` (funzioni fonti), nuovo `src/fonti-format.ts`; test `tests/fonti-format.spec.ts`.
- Produces: `AREA_LABELS`, `STATO_LABELS`, `STATO_COLORS`, `ROLE_LABELS_UI`, `itDate(iso)`, `groupByArea(items)`, `versioneLabel(v)`, `versionFormToDto(form)`, `appointmentFormToDto(form)`, `emptyToNull`, `isAdmin(session)`.
- [ ] Test: raggruppamento nell'ordine di `FONTE_AREE`; date italiane; form → DTO con vuoti `null`, numeri convertiti, `registerUnit` solo con registro di settore, `roleLabel` solo per «altro»; RED, GREEN; commit.

### Task 3: pagine

- Files: `src/pages/Ente.tsx`, `src/pages/Fonti.tsx`, `src/pages/FonteDettaglio.tsx`, `src/pages/Incarichi.tsx`.
- [ ] Ente: tipo, nome, link AT, fine mandato; dati storicizzati (aggiungi, cancella).
- [ ] Fonti: data (default oggi), filtro area, gruppi per area con stato a colori, avvisi, «dove cercarlo»; «aggiungi» crea la fonte da catalogo se manca e apre il dettaglio; fonti proprie.
- [ ] Dettaglio: linea del tempo delle versioni, modulo estremi (crea/modifica/cancella), non applicabile, link AT.
- [ ] Incarichi: attivi alla data e storico, avvisi di scadenza dalla checklist; modulo incarico (anche revoca); strutture (crea/modifica/cancella).
- [ ] `tsc`, lint, test, `vite build`; verifica nel browser sullo stack di sviluppo; commit.
