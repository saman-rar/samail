# Backup and restore

**What this covers:** what to back up (two databases, two bind mounts, the env file), the exact
commands, the restore order, and why losing the `stalwart` database breaks DKIM.
**Applies to:** Samail 0.1.0, Stalwart v1.1.0, production compose · **Last updated:** 2026-11-12

## 0. Short version (supported path)

`infra/scripts/samail` automates both directions and is safe to run from cron:

```bash
infra/scripts/samail backup                    # dumps both databases + env.prod, keeps the last 14
infra/scripts/samail restore <dir> --yes       # overwrites the live databases; requires --yes
```

`backup` writes `infra/backups/<UTC timestamp>/` containing `samail.dump`, `stalwart.dump`,
`env.prod` (mode 600 — it holds `ENCRYPTION_KEY`) and `MANIFEST.txt`. Both dumps are re-read with
`pg_restore --list` before the command reports success. `restore` stops the API, web and Stalwart,
restores the app database, **recreates** the Stalwart database owned by `stalwart` (so object
ownership is correct), restores it, restores the env file, and starts everything again.

Restore was exercised end to end: a project created after the snapshot was gone afterwards, while
the original project, domain, mailboxes, message and IMAP access survived. See
[release-checklist.md](./release-checklist.md).

## 1. What lives where

| Asset                          | Location                                                       | Contains                                                                 |
| ------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------ |
| App database                   | volume `samail_prod_postgres-data`, database `samail`          | users, projects, domains (references only), mailboxes, messages, API keys, templates, audit |
| Stalwart database              | **same volume**, database `stalwart`                           | domains, accounts, **DKIM private keys**, listeners, webhooks — with this stack's PostgreSQL data store, treat it as the home of the mail data too |
| Stalwart config                | volume `samail_prod_stalwart-etc` → `/etc/stalwart`             | `config.json` (declarative data-store document seeded by `stalwart-seed`) |
| Stalwart runtime data          | volume `samail_prod_stalwart-data` → `/var/lib/stalwart`        | the image's VOLUME — back it up anyway                                     |
| Secrets and host names         | `infra/.env.prod` (dev: `.env`)                                | `ENCRYPTION_KEY`, `JWT_SECRET`, DB and Stalwart passwords, domains       |
| TLS state (optional)           | volumes `samail_prod_caddy-data`, `samail_prod_caddy-config`   | ACME account and certificates; losing them only forces re-issuance        |

The development stack uses the volume names `samail_postgres-data` and `samail_redis-data`
(`infra/docker-compose.yml`); production uses the `samail_prod_*` names
(`infra/docker-compose.prod.yml`). Substitute accordingly if you back up a dev host.

## 2. Why the `stalwart` database is not optional

DKIM private keys are rows in Stalwart's own database, and Stalwart generates the zone file the API
uses for DNS (`apps/api/src/domains/zone-file.parser.ts`). Losing that database means:

- every domain and mailbox in Stalwart disappears, while `samail` still stores their `stalwartDomainId`;
  the dashboard then answers *"Domain no longer exists in Stalwart"* and sending fails;
- the DKIM key pairs are gone. New keys mean new selectors and new public keys, so the DKIM records
  you published no longer verify — mail keeps flowing but fails `dkim=` checks until you republish and
  re-verify every domain.

`ENCRYPTION_KEY` in `infra/.env.prod` is the second half of the same problem: mailbox passwords and
each domain's `noreply@` sending password are AES-256-GCM encrypted with it
(`apps/api/src/mailboxes/mailboxes.service.ts`, `apps/api/src/common/security/encryption.service.ts`).
Restore the database with a different key and every stored password becomes undecryptable — re-enabling
a disabled mailbox or sending from a restored domain fails until you reset those passwords.

## 3. Back up

Run as root, from the repository root. Both `pg_dump` calls go through the `postgres` service, so no
port has to be published.

```bash
cd /opt/samail
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DEST=/var/backups/samail/$STAMP
mkdir -p "$DEST"

docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod \
  exec -T postgres pg_dump -U samail -d samail -Fc > "$DEST/samail.dump"

docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod \
  exec -T postgres pg_dump -U stalwart -d stalwart -Fc > "$DEST/stalwart.dump"

tar czf "$DEST/stalwart-files.tar.gz" -C infra/stalwart etc data
install -m 600 infra/.env.prod "$DEST/env.prod"
ls -lh "$DEST"
```

Expected: two non-empty `.dump` files, a tarball, and `env.prod` with mode `-rw-------`. A dump of a
live database is consistent; the mail volume is not, which is why the raw copy below stops Postgres
first.

Raw volume copy (belt and braces — this is what lets you rebuild without `psql`), in the same shell
so `$STAMP` is still set:

```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod stop postgres
docker run --rm -v samail_prod_postgres-data:/data:ro -v /var/backups/samail/$STAMP:/backup alpine \
  tar czf /backup/postgres-volume.tar.gz -C /data .
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod start postgres
```

Stopping Postgres interrupts sending and IMAP for the duration — a few seconds on a small volume.
Never copy `/var/lib/postgresql/data` from a running server and call it a backup.

## 4. Restore

Restore the database and the env file **together**: the data is only readable with the same
`ENCRYPTION_KEY`, and the same `JWT_SECRET` keeps existing sessions valid.

1. **Stop everything** (never add `-v` — that would delete the volumes you are about to need):

   ```bash
   docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod down
   ```

2. **Restore the env file** from the backup, then set `STAMP` to that directory name so the next
   commands point at the same place (substitute the timestamp you are restoring):

   ```bash
   install -m 600 /var/backups/samail/<STAMP>/env.prod infra/.env.prod
   STAMP=<STAMP>
   ```

3. **Put the data back — one of two paths.**

   *From the dumps:* start Postgres alone, then restore into it in step 4.

   ```bash
   docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod up -d postgres
   docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod ps postgres
   ```

   *From the raw volume:* with the stack still down, replace the volume's contents — **this erases
   whatever is in it** — and then start Postgres.

   ```bash
   docker run --rm -v samail_prod_postgres-data:/data -v /var/backups/samail/$STAMP:/backup alpine \
     sh -c 'rm -rf /data/* && tar xzf /backup/postgres-volume.tar.gz -C /data'
   docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod up -d postgres
   ```

4. **Restore the two dumps** (skip this if you restored the volume). `--clean --if-exists` makes the
   restore repeatable; `--no-owner` avoids failures when role names differ:

   ```bash
   docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod \
     exec -T postgres pg_restore -U samail -d samail --clean --if-exists --no-owner < "/var/backups/samail/$STAMP/samail.dump"

   docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod \
     exec -T postgres pg_restore -U stalwart -d stalwart --clean --if-exists --no-owner < "/var/backups/samail/$STAMP/stalwart.dump"
   ```

5. **Restore Stalwart's bind mounts** so `config.json` matches the database:

   ```bash
   tar xzf "/var/backups/samail/$STAMP/stalwart-files.tar.gz" -C infra/stalwart
   ```

6. **Start the stack**:

   ```bash
   docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod up -d
   ```

## 5. Verify the restore

```bash
curl -fsS https://mail.example.com/health | jq
```

Expect `{"status":"ok","db":"ok",…}`. Then, in order:

1. `https://mail.example.com/login` accepts the superadmin that existed in the dump. Landing on
   `/setup` instead means the `samail` dump did not restore (no users).
2. **Domains** shows each domain `VERIFIED` with its DKIM selectors, and **Verify** still returns
   `PASS` — this proves Stalwart's zone file survived.
3. Sign in to webmail at `/mail` with one mailbox and open the inbox — proves accounts and stored
   passwords survived, i.e. `ENCRYPTION_KEY` matches.
4. Send one transactional message and check `dkim=pass` in the recipient's headers.

## 6. What this does not cover

The repository ships no backup schedule, no WAL archiving and no point-in-time recovery. The sequence
above is a cold, full backup: run it from cron or a systemd timer, keep copies off the host, and test a
restore on a staging host before you need one. It has not been executed as part of writing this page —
treat the commands as reviewed, not as a tested runbook for your host.
