# Release checklist — 2026-11-12

Status of every claim in this repository, split into what was **executed** and what was not.
Nothing in the first section is inferred from reading code; each line names the run that produced it.

**Environment used for verification:** Windows 11 host · Docker Desktop 29.9.3 (Linux engine) ·
Compose v5.7.0 · Node 24.20 · pnpm 12.18. The production stack ran as compose project `samail-prod`
with its own volumes (`samail_prod_*`), remapped host ports (8081/8443, 2525/2587/2465/2993/24190)
and `APP_DOMAIN=localhost` so Caddy used its internal CA. Both stacks (dev `samail`, prod
`samail-prod`) ran at the same time without sharing volumes, networks or ports.

---

## VERIFIED (executed here, result recorded)

### Code quality and tests

| Check | Command | Result |
| --- | --- | --- |
| Types | `pnpm typecheck` | **7/7 tasks**, exit 0 |
| Lint | `pnpm lint` | **5/5 tasks**, exit 0 |
| Unit | `pnpm test` | **135 API tests / 12 suites** + 5 SDK tests, all pass |
| Integration | `pnpm --filter @samail/api test:integration` | **50/50, 10 suites**, exit 0, against real Postgres + Redis + Stalwart |
| Bash syntax | `bash -n` on `setup.sh`, `install.sh`, `samail`, `01-stalwart-db.sh` | all exit 0 |

### Images and compose

| Check | Result |
| --- | --- |
| `docker compose … build api` | success — `samail/api:local`, **2.41 GB** (2 410 993 896 bytes; `docker images` briefly reported 558 MB because most layers are shared with the previous build — the exact byte count is the truth) |
| `docker compose … build web` | success — `samail/web:local`, **540 MB** |
| `docker compose … config` on the prod file | valid — 8 services (`stalwart-init` behind the `tools` profile) |
| Full `install.sh` orchestration | **success**: postgres → redis → stalwart-seed (exit 0) → stalwart (healthy) → stalwart-init (created listener + webhook) → stalwart restart (healthy) → migrate (exit 0) → api (healthy) → web (healthy) → caddy |
| `GET /health` through Caddy over TLS | **200** `{"status":"ok","db":"ok",...}` |
| `migrate` on an empty database | **7 migrations applied**, exit 0 |
| `migrate` re-run (idempotency) | **"No pending migrations to apply"**, exit 0 |
| `migrate` after the pnpm fix | no Corepack/network download in the log — pnpm 12.18 is baked into the image |
| `stalwart-init` re-run (idempotency) | `changed: false`, `action: unchanged` for listener and webhook, `restarted: false` |
| Dev + prod stacks at the same time | both healthy: `samail-*` (postgres, redis, stalwart) and all six `samail-prod-*` services |

### Product acceptance flow (production stack, through Caddy)

| Step | Result |
| --- | --- |
| `POST /api/v1/setup` with a wrong token | **401** `Invalid setup token` |
| `POST /api/v1/setup` with the installer's token | **201**, SUPERADMIN created |
| `POST /auth/login` | **201** |
| `POST /projects` | **201** |
| `POST /domains` (`samail.test`) | **201**, 6 DNS records: MX, SPF, DKIM ed25519, DKIM RSA, DMARC, PTR; DKIM selector `v1-ed25519-20261111` |
| `POST /mailboxes` ×2 | **201**, real Stalwart accounts `alice@` / `bob@` |
| `POST /api-keys` (`mail:send`) | **201**, key returned once |
| `POST /mail/send` via `x-api-key` | **201**, status `QUEUED` → **`DELIVERED`** through the Stalwart delivery webhook |
| IMAPS `bob@samail.test:2993` | message retrieved (from `noreply@samail.test`, subject "Acceptance run") |

### Persistence and recovery

| Check | Result |
| --- | --- |
| Docker Desktop restart (both stacks down/up) | containers recreated, project/domain/mailboxes/message and login intact |
| `samail backup` | both `pg_dump` files written and re-read with `pg_restore --list`; `env.prod` copied mode 600; manifest written |
| `samail restore <dir> --yes` | marker project created **after** the backup is gone; original project, domain (6 records), both mailboxes, message `DELIVERED`, login and IMAP all intact |
| `samail status` / `samail doctor` | status lists all services; doctor reports no problems (Docker, config, health endpoints, DNS info, disk) |
| `samail update` | rebuilt both images, ran `migrate`, recreated `api`/`web`, both healthy afterwards; existing data intact |
| `samail reset-admin-password owner@samail.test` | printed a new random password; old password now **401**, new password logs in **201** as `SUPERADMIN`; sessions revoked |
| `setup.sh --force` on the pre-existing `infra/.env.prod` | all six existing secrets byte-identical afterwards (SHA-256 of the secret lines), `SETUP_TOKEN` added, host names unchanged — the "never rotate `ENCRYPTION_KEY`" fix proven on real data |

### Security gates (handoff §6)

| Gate | Verified here |
| --- | --- |
| A — webhook SSRF | unit matrix (IPv4/IPv6/loopback/metadata/mapped/NAT64, credentials, protocols, DNS rebinding pin, redirect-off) **+ integration**: registration rejects `ftp://`, credential URLs and unresolvable hosts with 400 |
| B — mailbox authorization | unit: MEMBER dashboard token rejected for mailbox content/push, ADMIN accepted; HTTP + Socket.IO share the policy; mail tokens cannot reach admin APIs (separate token type) |
| C — untrusted content | iframe `sandbox=""`, CSP `default-src 'none'` with `img-src` limited to data/blob/cid; "Show images" is explicit per message |
| D — session invalidation | access tokens now checked against `tokenVersion` + `isActive` on every request; password change, role change and deactivation bump the version; mail tokens check mailbox `isActive` |
| E — mail semantics | sender/recipient/time matches may no longer finalise a status; multi-recipient outcomes aggregated from stored events |
| F — OTP | crypto `randomInt`, HKDF-HMAC key, constant-time compare, single-use via conditional `updateMany` (concurrent loser gets `verified:false`) — unit-tested |
| G — feature honesty | UI delete = move to Trash; permanent delete only from Trash; drafts/thread-view remain documented gaps |
| H — rate limiting | `trustProxy` is a CIDR list (prod: Docker bridge) and is actually passed to the Fastify adapter; `RATE_LIMIT_FORCE=1` lets tests run the real limiter — new integration test drives login to **HTTP 429** and proves a spoofed `X-Forwarded-For` cannot buy a fresh bucket |
| I — setup | one-time token required in production, constant-time compare, advisory-lock race safety, `409` after initialisation |

---

## IMPLEMENTED BUT NOT VERIFIED

- **Public ACME issuance.** Only Caddy's internal CA (`APP_DOMAIN=localhost`) was exercised. No public DNS or ports 80/443 were available.
- **SMTP/IMAP certificates inside Stalwart.** The test stack used Stalwart's self-signed certificate; DNS-01/import paths are documented, not executed.
- **External mail deliverability.** No port 25, PTR or public MX; only local two-mailbox delivery was proven.
- **GitHub Actions.** `.github/workflows/ci.yml` mirrors the local commands but was never run in GitHub (no repository credentials here).
- **Browser e2e against the production stack.** The Playwright suite still targets the development stack; it was not re-run this session.
## BLOCKED

- Public TLS/ACME, public DNS, PTR and Internet deliverability — require a public host the user controls.
- GitHub Actions execution — requires repository access and credentials.

## NOT IMPLEMENTED

- **API image size 2.41 GB.** The runtime stage is the build stage (deliberate: `pnpm deploy --prod` drops the generated Prisma client). Path to ~400 MB is documented but not executed.
- **Edge/proxy rate limiting** (Caddy).
- **Draft persistence and full-thread conversation view** (documented gaps since phase 4).
- **Scheduled backups** — `samail backup` works, but nothing runs it on a timer.
- **Automatic rollback** — intentionally absent; a migration is not reversed by an image rollback.

---

## Defects found by verification (and fixed)

| Defect | Found by | Fix |
| --- | --- | --- |
| `trustProxy` was parsed into config but the Fastify adapter still hardcoded `true` — limits were spoofable | the new 429 integration test | adapter uses `config.http.trustProxy` |
| `samail reset-admin-password` hid failures (inline `node -e` piped into `tail`) and Git Bash rewrote `/app/…` arguments | running the command | script now ships as `apps/api/scripts/reset-admin-password.mjs`, called with relative paths, empty output is a hard error |
| `pg_restore --no-owner` left Stalwart's tables owned by the superuser → "permission denied for table" after restore | the backup/restore drill | Stalwart DB recreated owned by `stalwart`, dump restored with `--role=stalwart --exit-on-error` |
| The migrate container downloaded pnpm from the network on start | `migrate` re-run logs | `npm install -g pnpm@12.18.0` at build time |

## Corrections to earlier reports

| Earlier claim | Reality |
| --- | --- |
| phase-6: "migrate service keeps pnpm and the Prisma CLI out of the runtime image" | The migrate service runs the **same** image, whose runtime stage is `FROM build`; pnpm and the Prisma CLI are present (that is why 2.51 GB). |
| phase-6/install.md: "the API container runs `db:deploy` before `node dist/main.js`" | Migrations run in the separate `migrate` service; the API entrypoint only starts the server. |
| install.md: "the compose file does not forward `SMTP_HOST`, so submissions fail" | `SMTP_HOST=stalwart`, `SMTP_PORT=587` are set in `docker-compose.prod.yml`; sending was verified. |
| install.md: known gap about `01-stalwart-db.sql` hardcoding the password | The file was removed; only the env-driven `01-stalwart-db.sh` remains. |
| phase-5/6: prod and dev can co-exist because project names differ | Stalwart's `etc`/`data` bind mounts were shared. Prod now uses dedicated named volumes (`samail_prod_stalwart-etc/-data`). |
