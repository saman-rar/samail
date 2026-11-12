# Install Samail in production

**What this covers:** bringing the production stack up on one Linux host — prerequisites, secrets,
Stalwart bootstrap, the first superadmin, upgrades and logs.
**Applies to:** Samail 0.1.0, Stalwart v1.1.0, Docker Compose v2 · **Last updated:** 2026-11-11

All commands run from the repository root. The production stack is
`infra/docker-compose.prod.yml`; `infra/docker-compose.yml` is the development stack — no Caddy, no
image builds, and Postgres/Redis published on the host. The two stacks can run side by side only if
the mail ports are overridden (`SMTP_PORT`, `SUBMISSION_PORT`, … in `infra/.env.prod`), because the
development stack publishes the standard ports.

## 1. Prerequisites

| Requirement                                              | Why                                              |
| -------------------------------------------------------- | ------------------------------------------------ |
| Linux host with a public IPv4 address                    | MX, PTR and the TLS certificates all point at it |
| Docker Engine with Compose v2 (`docker compose version`) | six services, four images, two builds            |
| `git`, `bash`, `openssl`                                 | checkout, the installer scripts, secret generation |
| Two DNS names you control                                | `APP_DOMAIN` for the dashboard, `MAIL_HOSTNAME` for mail |
| ~2 GB RAM, ~10 GB disk                                   | Postgres, Redis, Stalwart, API and web images    |

**Node.js and pnpm are not required on the host.** Images are built from the repository by Docker;
the only host tools are Docker, bash and openssl.

Inbound ports:

| Port      | Service                                                     |
| --------- | ----------------------------------------------------------- |
| 25        | SMTP from other mail servers                                |
| 80, 443   | Caddy — ACME challenge, HTTPS, dashboard, webmail, API, Stalwart's HTTP surface |
| 465       | submissions, implicit TLS                                   |
| 587       | submission, STARTTLS                                        |
| 993       | IMAPS                                                       |
| 4190      | ManageSieve                                                 |

Outbound 25 must be open as well; many providers block it by default. Port 143 is **not** published
by the production compose file — IMAP clients must use 993 (see
[mail-clients.md](./mail-clients.md)).

## 2. Get the code

```bash
git clone <your-repository-url> /opt/samail
cd /opt/samail
```

## 3. Generate secrets

```bash
bash infra/scripts/setup.sh
```

It prompts for the dashboard domain, the mail hostname and an ACME contact address, writes
`infra/.env.prod` (mode `600`, gitignored) and prints the **one-time setup token** for the first-run
wizard. Non-interactive form:

```bash
bash infra/scripts/setup.sh \
  --app-domain mail.example.com \
  --mail-hostname mail.example.com \
  --email admin@example.com --yes
```

| Behaviour     | Detail                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------ |
| Output        | `infra/.env.prod`, mode `600`, gitignored                                                   |
| Existing file | refuses to overwrite; `--force` updates host names but **preserves every existing secret**   |
| Requires      | `openssl` on `PATH`                                                                         |

The generated `ENCRYPTION_KEY` encrypts mailbox passwords and DKIM keys at rest. `--force` never
rotates it: replacing the key would make stored mailbox passwords undecryptable. Back the file up
together with the database ([backup-restore.md](./backup-restore.md)).

## 4. Install

```bash
bash infra/scripts/install.sh            # add --build on the first run of a fresh checkout
```

The installer needs only Docker. In order it:

1. validates `infra/.env.prod` and the Docker installation,
2. starts Postgres, Redis and Stalwart — a one-shot `stalwart-seed` service writes the declarative
   Stalwart data-store config (`infra/stalwart/config.prod.json`) into the production-only
   `stalwart-etc` volume before Stalwart starts,
3. creates the 587 submission listener and the delivery webhook through Stalwart's management API
   (`stalwart-init`),
4. restarts Stalwart so v1.1.0 loads both,
5. runs the `migrate` service (`prisma migrate deploy`), then starts `api`, `web` and `caddy`, and
   waits for health.

The production Stalwart state lives in dedicated named volumes (`samail_prod_stalwart-etc`,
`samail_prod_stalwart-data`), so a development stack in the same checkout can never share its config
or data.

Verify:

```bash
infra/scripts/samail status
curl -fsS https://mail.example.com/health
```

`status` should show `api` and `web` as `healthy`. `/health` sits outside the `/api/v1` prefix and
returns:

```json
{ "status": "ok", "db": "ok", "dbLatencyMs": 1.2, "version": "0.1.0", "uptimeSeconds": 42, "timestamp": "..." }
```

`status: "degraded"` means the API is up but cannot reach Postgres — run `infra/scripts/samail doctor`.

## 5. Create the first superadmin

Open `https://mail.example.com`. The root page redirects to `/overview`, which sends you to `/login`,
which redirects to `/setup` while `GET /api/v1/setup/status` reports `{"requiresSetup": true}`.

Fill in name, email, a password of at least 10 characters, and the **setup token** printed by
`setup.sh`. The token is required in production (the API refuses to start without `SETUP_TOKEN`),
compared in constant time, and becomes inert once a superadmin exists — later attempts receive
`409`. Concurrent submissions are serialised with a Postgres advisory lock, so two fresh setups can
never both create an administrator.

If you lose the token before completing setup, read it from `infra/.env.prod`:

```bash
grep '^SETUP_TOKEN=' infra/.env.prod
```

### Mailbox access policy

Project `OWNER`/`ADMIN` accounts (and `SUPERADMIN`) can open any mailbox in their project from the
dashboard — they can already reset its password, so this grants no extra power. A plain project
`MEMBER` sees mailbox metadata but cannot read mailbox content or subscribe to its push feed; those
users sign in at `/mail/login` with the mailbox's own credentials. The same rule applies to the HTTP
mail API and to the Socket.IO push channel.

## 6. Point DNS at the host

Caddy obtains certificates for `APP_DOMAIN` and `MAIL_HOSTNAME`, so both names must resolve to this
host before the stack is useful. Publish the A records, then the mail records (MX, SPF, both DKIM
selectors, DMARC) — full table, `dig` checks and spam triage in
[dns-and-deliverability.md](./dns-and-deliverability.md). Issuance is retried with backoff, so starting
the stack before DNS is in place only delays HTTPS; it does not break anything.

SMTP and IMAP need their **own** certificate inside Stalwart: Caddy's certificate secures HTTP only.
See [tls-and-proxy.md](./tls-and-proxy.md).

## 7. Check transactional sending

The API submits mail to Stalwart over the compose network (`SMTP_HOST=stalwart`, `SMTP_PORT=587`);
the 587 listener is created by `install.sh`. Send one message over the API or the SDK and watch
`/logs` for its status timeline; expected status is `DELIVERED`.

If sending fails with `ECONNREFUSED`, the listener is missing — re-run:

```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod run --rm stalwart-init
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod restart stalwart
```

## 8. Day-to-day management

`infra/scripts/samail` is the single entry point. It needs only Docker:

```bash
infra/scripts/samail status                  # container states and health
infra/scripts/samail logs api                # follow one service
infra/scripts/samail doctor                  # env, containers, health endpoints, DNS, disk
infra/scripts/samail backup                  # logical dumps of both databases + env.prod
infra/scripts/samail update                  # rebuild images, migrate, recreate api/web
infra/scripts/samail reset-admin-password you@example.com
infra/scripts/samail restore <backup-dir> --yes
```

## 9. Logs

```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod logs -f --tail=100 api
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod logs --since 30m caddy
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod logs -f stalwart
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod logs api | grep '"level":50'
```

Production logs are pino JSON (no pretty-printer; that is development only). Level `50` is `error`,
`40` is `warn`. Every response carries an `x-request-id` header, and the same id is attached to that
request's log line — grep it to follow one failing call. Request bodies, cookies and `x-api-key` are
redacted (`apps/api/src/logger.ts`). `GET /health` is not logged.

## 10. Upgrade

```bash
cd /opt/samail
git pull
infra/scripts/samail update
```

`update` rebuilds the images, runs `migrate` (`prisma migrate deploy`, never `migrate dev`), then
recreates `api` and `web`. Migrations are forward-only — there are no down migrations. Back up before
upgrading; rolling the code back across a migration means restoring the database too. An image
rollback alone does not reverse a migration.

## 11. Troubleshooting

| Symptom                                   | Check                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------ |
| `api` restarts in a loop                  | `docker compose … logs api` — every invalid env var is printed by name, then the process exits |
| `api` exits with "SETUP_TOKEN: required"   | `setup.sh` was not run against this env file; re-run it (secrets are preserved)              |
| Caddy serves no certificate               | both names resolve here, ports 80/443 reachable, `docker compose … logs caddy` shows the ACME error |
| 502 from Caddy                            | `infra/scripts/samail status` — Caddy proxies `api:4000` and `web:3000`; a starting API answers 502 |
| Setup form rejects the token              | compare with `grep '^SETUP_TOKEN=' infra/.env.prod`                                        |
| Sending fails with `ECONNREFUSED`         | missing 587 listener — see §7                                                              |
| A port is already in use                  | change `HTTP_PORT`, `HTTPS_PORT`, `SMTP_PORT`, `SUBMISSION_PORT`, `SUBMISSIONS_PORT`, `IMAPS_PORT` or `SIEVE_PORT` in `infra/.env.prod` |
| Dashboard loads, every call fails with 401 | `JWT_SECRET` changed after login — sign in again                                          |
| Mail is delivered but lands in spam       | DKIM/DMARC/PTR — [dns-and-deliverability.md](./dns-and-deliverability.md)                   |
