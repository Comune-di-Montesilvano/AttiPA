# Backup e ripristino del database

Il servizio `db-backup` (in `docker-compose.yml`) fa ogni notte un backup completo del database con `pg_dump`
(formato custom) nel volume `postgres_backups`. Contiene tutto: operatori, impostazioni, leggi e regolamenti con
chunk ed embedding, fonti dell'ente, conversazioni. Per spostare solo la configurazione dell'ente su un'altra istanza
c'è invece «Esporta configurazione» nella pagina Fonti.

| Variabile | Default | Significato |
|---|---|---|
| `BACKUP_HOUR` | `2` | ora del backup (0-23) |
| `BACKUP_RETENTION_DAYS` | `14` | giorni conservati: i file più vecchi si cancellano solo dopo un backup riuscito |
| `TZ` | `Europe/Rome` | fuso orario dell'ora del backup |

File: `/backups/attipa-AAAA-MM-GG-HHMM.dump`. Il log del servizio riporta nome e dimensione di ogni backup e i file
eliminati, mai il contenuto. Con podman usare `podman compose` (o `podman` con il nome del container) al posto di
`docker compose`.

> I backup contengono dati personali e i testi dell'ente: proteggerli come il database e non metterli nel repository.
> Il volume sta sullo stesso server del database: per un disco guasto o un server perso serve una copia altrove
> (sistema di backup dell'ente), almeno periodica.

## Operazioni

Backup subito (es. prima di un aggiornamento):

```bash
docker compose run --rm db-backup ora
```

Elenco dei backup:

```bash
docker compose exec db-backup ls -lh /backups
```

Copia fuori dal server (nella cartella corrente):

```bash
docker compose cp db-backup:/backups/attipa-AAAA-MM-GG-HHMM.dump .
```

## Ripristino

Sostituisce l'intero database con il backup scelto. Prima un backup dello stato attuale, poi il backend fermo, perché
niente scriva durante il ripristino:

```bash
docker compose run --rm db-backup ora
docker compose stop backend
docker compose exec db-backup sh -c 'dropdb --force "$PGDATABASE" && createdb "$PGDATABASE" \
  && pg_restore --exit-on-error --no-owner -d "$PGDATABASE" /backups/attipa-AAAA-MM-GG-HHMM.dump'
docker compose start backend
```

Su un altro server: avviare `postgres` e `db-backup` (`docker compose up -d postgres db-backup`), copiare il file nel
volume con `docker compose cp attipa-AAAA-MM-GG-HHMM.dump db-backup:/backups/` e seguire gli stessi passi. Il backup
deve venire da una versione di AttiPA uguale o precedente: all'avvio il backend applica le migrazioni mancanti.

Verifica: le pagine Fonti e Norme mostrano gli stessi dati; per un controllo puntuale contare le righe di qualche
tabella prima e dopo, es.
`docker compose exec db-backup psql -At -c "select count(*) from source_versions"`.

## Prova di ripristino senza toccare il database

```bash
docker compose exec db-backup sh -c 'createdb attipa_prova \
  && pg_restore --exit-on-error --no-owner -d attipa_prova /backups/attipa-AAAA-MM-GG-HHMM.dump \
  && psql -At -d attipa_prova -c "select count(*) from document_chunks"; dropdb attipa_prova'
```
