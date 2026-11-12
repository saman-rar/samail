# Phase 6 — Production readiness

> **Correction (2026-11-12, phase 7).** Two statements in this report do not match the code and are
> superseded: the runtime image *does* contain pnpm and the Prisma CLI (its runtime stage is
> `FROM build` — that is why the image is 2.51 GB), and migrations are applied by the separate
> `migrate` service, not by the API entrypoint. The compose orchestration this report lists as
> unverified has since been executed end to end; see
> [phase-7-takeover.md](./phase-7-takeover.md) and [../release-checklist.md](../release-checklist.md).

**Date:** 2026-11-11
**Status:** artefacts complete. Both images build and run: the API answers `/health` 200 and logs in
as the existing superadmin, the web image serves `/login` and `/mail/login`. The full Caddy-fronted
compose stack, ACME and the GitHub workflow remain unexecuted (§3).

---

## 1. What was built

### Images

| File | Notes |
| --- | --- |
| `apps/api/Dockerfile` | Multi-stage. Build stage installs the workspace, generates the Prisma client and builds `@samail/api` **with its dependencies** (`turbo run build --filter=@samail/api...`). The runtime stage reuses the built workspace and runs `node apps/api/dist/main.js` as the non-root `node` user. |
| `apps/web/Dockerfile` | Multi-stage, Next.js `output: 'standalone'` (`NEXT_OUTPUT=standalone`), `NEXT_PUBLIC_API_URL` as a build arg, static assets copied next to the bundle. |
| `.dockerignore` (root) | Keeps `node_modules`, `.next`, `dist`, `.git` and `infra` out of the build context. |

Two findings shaped these files, both from actually building them:

1. **Workspace packages must be built before the app.** Compiling the API or web alone produced 162
   and 1 module-resolution errors respectively, because `@samail/contracts` is consumed from its
   `dist`. Both images now build the dependency graph with turbo.
2. **`pnpm deploy --prod` silently drops the generated Prisma client** (the client is written into
   the store by `prisma generate`, and a prod deploy re-creates the package without it), so the API
   runtime ships the built workspace instead. The trade-off is size (2.51 GB) — see §6.

### Compose, proxy, TLS

- `infra/docker-compose.prod.yml` — project `samail-prod` (deliberately distinct from the dev
  project so the two can co-exist on one host), Postgres/Redis unpublished, Stalwart on the mail
  ports, API and web only on the compose network, Caddy as the sole HTTP entry point, and a
  **`migrate` service** that runs `pnpm --filter @samail/api db:deploy` before the API starts.
- `infra/caddy/Caddyfile` — one origin for the dashboard, webmail and `/api/*` (no CORS preflight,
  first-party cookies), Stalwart's HTTP surface on the mail hostname, HSTS and hardening headers.
- `docs/tls-and-proxy.md` — why Caddy owns 80/443, and the two ways to give Stalwart a certificate
  for SMTP/IMAP (DNS-01 recommended; imports as the fallback).

### Setup wizard

`infra/scripts/setup.sh` writes `infra/.env.prod` (mode 600) with generated secrets
(`JWT_SECRET`, `ENCRYPTION_KEY` as 64 hex chars, `POSTGRES_PASSWORD`, `STALWART_DB_PASSWORD`,
`STALWART_WEBHOOK_SECRET`, `STALWART_ADMIN_PASSWORD`), validates hostnames and the ACME address,
refuses to overwrite without `--force`, and fails if any `change-me` placeholder survives.

Verified for real: `bash -n` clean, a non-interactive run produced **0 remaining placeholders**, the
substituted hostnames/URLs were correct, and `ENCRYPTION_KEY` was exactly 64 characters.

### CI

`.github/workflows/ci.yml` — three jobs: **quality** (install, typecheck, lint, unit, build),
**integration** (compose stack, test database, migrations, Stalwart configuration, 48 tests) and
**e2e** (full compose stack, build, Chromium, Playwright). YAML parses; the jobs mirror the exact
commands that pass locally.

### Docs

`docs/install.md`, `dns-and-deliverability.md`, `api-reference.md`, `sdk.md`, `mail-clients.md`,
`backup-restore.md`, `tls-and-proxy.md`, and `docs/README.md` as the index.

Writing them against the code (rather than the brief) corrected three assumptions: the SDK methods
are `sendMail`/`sendOtp`/… not `mail.send`; there is no IMAP port 143 listener; and DKIM normally
publishes two records (`ed25519` + `RSA`).

The same pass surfaced two real defects in the compose stack, both fixed here:

- the API service had no `SMTP_HOST`/`SMTP_PORT`, so transactional sending would have dialled
  `127.0.0.1:587` inside its own container;
- `postgres/init/01-stalwart-db.sql` hardcoded the Stalwart role password while `setup.sh` generates
  a random one. It is now `01-stalwart-db.sh` and reads `STALWART_DB_PASSWORD`.

---

## 2. Verified

| Check | Result |
| --- | --- |
| `docker build` — API image | **success**, `samail/api:phase6`, 2.51 GB |
| `docker build` — web image | **success**, `samail/web:phase6`, 540 MB (standalone) |
| API container from that image, production env, live Postgres/Redis/Stalwart | **healthy**, `GET /health` → **200**, `POST /api/v1/auth/login` → **201** as `saman` |
| Web container from that image | **healthy**, `GET /login` → **200** (12.5 kB), `GET /mail/login` → **200** |
| `docker compose … config` for the prod file | **valid**, 7 services: postgres, migrate, redis, stalwart, api, web, caddy |
| `infra/scripts/setup.sh` | `bash -n` clean; real run: 0 placeholders, correct hosts, 64-char key |
| CI workflow YAML | parses (`yaml.safe_load`) |
| Docs | written from the code; the six files plus index exist |

Two defects were found by running the image rather than by reading the Dockerfile: the runtime had
no per-package `node_modules` (so `reflect-metadata` was missing), and `corepack` tried to download
pnpm at container start. Both are fixed; the container above is the proof.

## 3. Not verified (and why)

- **Full `docker compose -p samail-prod up`** — never completed end to end. The first attempt
  collided with the development project (both used `name: samail`), which replaced the dev
  containers; the dev stack and its data were restored immediately and the prod project renamed.
  Both images were then verified individually against the live stack, but the compose orchestration
  (migrate service, dependency ordering, Caddy) has not run as a unit.
- **Caddy / ACME** — not exercised; it needs public DNS and ports 80/443.
- **GitHub Actions** — the workflow has never run. It is a transcription of local commands, not a
  green pipeline.
- **`migrate` service** — the compose file is valid, but the service has not run.

## 4. Deviations

| Decision | Reason |
| --- | --- |
| Production project name `samail-prod` | A shared `name:` made prod replace the dev containers. |
| API image ships the built workspace | `pnpm deploy --prod` loses the Prisma client; correctness beat size. |
| Runtime runs as `node`, no `apt-get` | Debian mirrors are not reliably reachable during builds; Prisma's engines are statically linked. |
| Migrations in a `migrate` service, not the entrypoint | Keeps pnpm and the Prisma CLI out of the runtime image, and makes migration failures visible as a failed service instead of a crash loop. |

## 5. What to run to finish the verification

```bash
docker compose -p samail-prod --env-file infra/.env.prod -f infra/docker-compose.prod.yml build
docker compose -p samail-prod --env-file infra/.env.prod -f infra/docker-compose.prod.yml up -d
curl -fsS https://$APP_DOMAIN/health           # through Caddy
```

The API half of that was done manually: the image was started on the compose network with the same
environment the compose file passes, and answered 200/201.

## 6. Known gaps

- **API image size is 2.51 GB** because it carries dev dependencies. The path to ~400 MB is
  `pnpm deploy --prod` into a clean tree plus an explicit `prisma generate` against the deployed
  schema; that needs a Docker build to validate, which this environment could not complete.
- **No `docker-compose.prod.yml` e2e run.** The browser suite still runs against the development
  stack; pointing it at the production stack is a follow-up.
- **CI is unproven.** Expect the first run to need fixes (service readiness, Stalwart listener
  timing), because it has never executed.
- **Backups are documented, not automated.** `docs/backup-restore.md` gives commands; there is no
  cron or retention policy.
- **No rate limiting on the proxy** (Caddy) — application-level limits exist, edge limits do not.
