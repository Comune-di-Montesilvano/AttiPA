# AttiPA

Redazione assistita di atti amministrativi per gli enti locali: determine, ordinanze, decreti,
richieste di variazione di bilancio, atti del personale.

AttiPA mette insieme la contabilità dell'ente (Tinn, in sola lettura), i regolamenti interni,
la normativa nazionale e i modelli di atto, e usa un modello linguistico a scelta dell'ente
(locale per default) per proporre testi e controlli: capitolo e disponibilità, incentivi,
contributo ANAC, CIG/CUP, oggetto entro 255 caratteri.

> Stato: in sviluppo. Login su Active Directory, assistente che interroga la contabilità
> Tinn e server MCP (facoltativo) presenti; mancano base documentale e redazione degli atti.

## Componenti

| Servizio | Tecnologia | Ruolo |
|---|---|---|
| `frontend-admin` | React + Vite, nginx | interfaccia operatori |
| `backend` | NestJS | API, orchestrazione, assistente IA (provider compatibili OpenAI), server MCP con token personali |
| `tinn-gateway` | FastAPI + Firebird 5 embedded | sync giornaliera del backup Tinn, query in sola lettura |
| `docgen` | FastAPI + LibreOffice + pandoc | conversione documenti (RTF/DOCX/ODT → PDF) e import in Markdown |
| `normattiva-gateway` | FastAPI + normattiva2md | leggi vigenti da Normattiva in Markdown |
| `postgres` | Postgres 18 + pgvector | operatori, impostazioni, leggi e regolamenti con le versioni e la ricerca, fonti dell'ente (atti, incarichi, strutture) |
| `db-backup` | Postgres 18 (`pg_dump`) | backup completo del database ogni notte, conservato 14 giorni |
| `ollama` | Ollama (facoltativo, profilo `llm-locale`) | modello locale: i dati non escono dal server |

## Avvio in sviluppo

```bash
cp .env.example .env      # decommentare COMPOSE_FILE; POSTGRES_PASSWORD, JWT_SECRET,
                          # LDAP_HOST=mock (admin/admin) e credenziali SFTP Tinn
docker compose build
docker compose up -d
```

Interfaccia su http://localhost:3000. Primo ripristino del DB Tinn:

```bash
docker compose exec tinn-gateway python -m app.sync
```

Assistente con modello locale (lento senza GPU):

```bash
docker compose --profile llm-locale up -d ollama
docker compose exec ollama ollama pull qwen3:4b   # poi LLM_MODEL=qwen3:4b nel .env
docker compose up -d backend
```

Ricerca per significato nelle norme: un modello di embedding sullo stesso endpoint
(`docker compose exec ollama ollama pull bge-m3`, poi `LLM_EMBED_MODEL=bge-m3`). Senza, la ricerca è per parole.

Fonti dell'ente: l'admin imposta tipo e nome dell'ente (`PUT /api/fonti/ente`), poi carica gli estremi di statuto,
regolamenti, DUP, bilancio, PIAO, incarichi; `GET /api/fonti/checklist` segnala cosa manca o è scaduto alla data.
L'assistente e i client MCP li leggono con lo strumento `fonti_vigenti` per scrivere le premesse degli atti.
«Dove cercarlo» punta al link della fonte, poi a quello della versione, poi alla pagina del ramo di Amministrazione
Trasparente impostata in Ente, poi alla home. Tutti gli operatori leggono il testo di ogni versione pubblicata e ne
aprono il file originale (`/testi/:id`).

## Produzione

`docker-compose.yml` con le immagini firmate di `ghcr.io/comune-di-montesilvano/attipa-*`
(stack Portainer da git, podman rootless), opzionalmente dietro Traefik con
`docker-compose.traefik.yml`. Verifica delle firme: `VERIFY_IMAGES=true` o
`scripts/verify-images.sh <tag>`. Obbligatori nel `.env`: `POSTGRES_USER`, `POSTGRES_PASSWORD`,
`JWT_SECRET` (`openssl rand -hex 32`) e la configurazione `LDAP_*` di Active Directory.

Configurazione dell'ente da un'istanza all'altra: pagina Fonti, «Esporta configurazione» (file `.json.gz` con fonti,
incarichi, strutture, note sui capitoli e testi dell'ente) e, sull'istanza nuova, «Importa configurazione» (anteprima,
poi import; solo su un'istanza senza fonti). Le leggi Normattiva non sono nel file: quelle del catalogo si scaricano da
sole, quelle aggiunte a mano vengono rimesse in coda. Il file contiene dati dell'ente: non metterlo nel repository.

Backup del database: il servizio `db-backup` fa ogni notte un `pg_dump` completo nel volume `postgres_backups` e lo
conserva 14 giorni (`BACKUP_HOUR`, `BACKUP_RETENTION_DAYS`). Copia fuori dal server e ripristino:
[docs/backup-database.md](docs/backup-database.md).

## Licenza

[EUPL-1.2](LICENSE).
