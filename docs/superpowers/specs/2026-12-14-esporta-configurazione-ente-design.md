# Export and import of the entity configuration — design

## Why

Going to production must not mean re-entering every source by hand. The local instance already holds the
entity's catalogue (sources and versions, appointments, org units, chapter notes, the entity's own texts): one
file exported here and imported there carries it over. A periodic full database backup is a separate PR
(ops, outside the app).

## Goals

- Admin exports the entity configuration as one file from the admin UI.
- Admin imports that file into a fresh instance: preview first (counts, warnings), then apply all-or-nothing.
- Imported texts are searchable right away (full text); embeddings are recomputed in background.
- State laws from Normattiva are not copied: the catalogue ones download by themselves, the ones added by hand
  are queued for download from their URN.

## Non-goals

- Merging into an instance that already has a configuration (no conflict rules, no duplicates risk).
- Chats, users, API tokens, runtime state (Normattiva turns, queues), Tinn data.
- Full database backup (PR 2).

## Anti-goals

- A file that silently imports half the data, or imports into a populated instance.
- New dependencies for the format.
- The exported file in the repo: it carries real names (acts, appointments). It moves only between the two
  machines.

## Approaches

1. **One gzip JSON file through the API and the admin UI** (chosen). Node's built-in zlib, no new dependency;
   PDFs base64 inside. About 55 MB today (42 MB of PDFs). Rows go through TypeORM repositories, so a newer
   schema fills new columns with defaults.
2. ZIP with JSON plus PDF files: nicer to inspect, but needs a zip library (new dependency, supply chain).
3. `pg_dump` of selected tables: no code, but tied to the exact schema, needs shell access in production and
   does not rebuild chunks/embeddings or queue laws.

## Design

- File `attipa-configurazione-YYYY-MM-DD.json.gz`: `{ formato: 'attipa-configurazione', versione: 1,
  esportato, migrazione, dati }`. `migrazione` = last migration name of the exporting instance; import refuses a
  file whose migration the target does not know (target older than source).
- `dati`: settings `ente` and `assistente.contesto`; `entity_facts`, `org_units`, `sources`, `source_versions`,
  `appointments`, `chapter_notes`; documents not from Normattiva with all their versions (markdown, warnings,
  status, original PDF base64); `leggi`: URN and title of Normattiva laws not from the catalogue.
- IDs are kept, so every reference (source → document, version → document version, appointment → org unit,
  version → replaced/closing version) stays valid.
- Import precondition: no sources, appointments, org units, chapter notes, entity facts, non-Normattiva
  documents. Otherwise 409 with what is already there.
- Published versions get their chunks rebuilt in the same transaction (same chunker as publishing);
  embeddings and law downloads are queued after commit.
- Routes (admin): `GET /fonti/configurazione` (download), `POST /fonti/configurazione` multipart `file`,
  `?anteprima=true` for the preview. Upload limit 200 MB on that route only.
- UI: «Esporta configurazione» and «Importa configurazione» on the Fonti page; import shows the preview and
  asks for confirmation.
- Logs: counts only, never file contents.

## Left to the builder

Module placement, DTO names, test split, exact UI layout.
