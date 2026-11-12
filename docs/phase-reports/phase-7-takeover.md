# Phase 7 — Takeover audit, security closure, verified production deployment

**Date:** 2026-11-12
**Scope:** continue the existing implementation from the phase-6 handoff — no scaffold regeneration, no
rewriting of working features. This report covers what the takeover changed and what was **executed**.
The full claim register lives in [../release-checklist.md](../release-checklist.md).

---

## 1. Starting point

- Branch `main`, one commit (`b2faa6e`, "phase 3 finished"); phases 4–6 existed only as uncommitted
  working-tree changes.
- Dev stack volumes `samail_postgres-data` / `samail_redis-data` and the retained pre-rename volumes
  were treated as user data and never reset, pruned or restored over.
- Two delegated audits could not run in this environment (`subagent_execution_failed`); the audit was
  performed directly. Findings are in `TAKEOVER.md`.

## 2. Security gates closed

| Gate | Change |
| --- | --- |
| A — webhook SSRF | New `apps/api/src/outbound-webhooks/webhook-url-guard.ts`: public-HTTPS policy, IPv4/IPv6 block list (loopback, RFC1918, CGNAT, link-local/metadata, ULA, multicast, TEST-NET, 6to4/Teredo, IPv4-mapped/compatible/NAT64), resolution at registration **and** delivery, connection pinned to the validated address, redirects never followed. Wired into `WebhookEndpointsService.create/update` (400) and `WebhookDispatcher.post` (delivery fails closed). Local receivers only under `NODE_ENV=test` or `WEBHOOK_ALLOW_PRIVATE_TARGETS` outside production (rejected in production by the env schema). |
| B — mailbox authorization | Mailbox content and push subscriptions now require project `OWNER`/`ADMIN` (SUPERADMIN acts as OWNER); plain `MEMBER` keeps metadata but must use the mailbox's own login. Applied to HTTP (`WebmailService.context`) and Socket.IO (`MailboxSocketGuard`). |
| C — untrusted email content | Reading pane keeps `sandbox=""` and now injects `Content-Security-Policy: default-src 'none'; img-src data: blob: cid: …`; remote images are blocked until the user clicks "Show images" for that message. |
| D — session invalidation | `JwtAuthGuard` and `MailAuthGuard` check `isActive` and `tokenVersion` against the database on every request; role changes and deactivation bump `tokenVersion`; mailbox tokens require an active mailbox. |
| E — mail semantics | Sender/recipient/time correlation is marked ambiguous and may no longer produce a final status; multi-recipient outcomes are aggregated from stored events (all delivered → DELIVERED, all failed → BOUNCED, mixed → DELIVERED with per-recipient detail in the event log). |
| F — OTP | Verification is now a conditional `updateMany` (`consumedAt IS NULL AND attempts < max`), so concurrent correct verifications cannot both succeed; unit test covers the losing claim. |
| H — rate limiting | `TRUST_PROXY` is parsed as `false`/`true`/CIDR list; production compose passes the Docker bridge range instead of `trustProxy: true`. `RATE_LIMIT_FORCE=1` lets tests exercise the real limiter. |
| I — setup | `SETUP_TOKEN` (32+ chars) required in production, compared in constant time over SHA-256 digests, wizard field added; setup runs under a Postgres advisory lock with a re-check, and returns `409` once initialised. |

## 3. Production deployment fixes

| # | Problem found in the audit | Fix |
| --- | --- | --- |
| B1 | Prod composed Stalwart with the same `./stalwart/etc` + `./stalwart/data` bind mounts as dev — prod would read dev's config and DB secret | Dedicated named volumes `samail_prod_stalwart-etc` / `samail_prod_stalwart-data` |
| B2 | No declarative Stalwart bootstrap in the prod path (wizard only) | `stalwart-seed` one-shot writes `infra/stalwart/config.prod.json` (env-var DB secret) into the etc volume when absent |
| B3 | Nothing created the 587 listener / delivery webhook in prod | `stalwart-init` one-shot (API image, `--no-restart`) + `install.sh` restart step; `stalwart-configure.mjs` gained `--no-restart` |
| B4 | `setup.sh --force` regenerated every secret, including `ENCRYPTION_KEY` | Secrets are read from the existing file and preserved; only host names change |
| B5 | `01-stalwart-db.sql` (hardcoded dev password) still present next to the env-driven `.sh` | Removed |
| B6 | Dev and prod mail ports collide | Prod ports are env-overridable; the isolated run remapped all of them |
| B7 | Phase-5 migration was applied by hand on the dev DB | `migrate` verified on an empty volume (7/7) and re-run (no-op); dev bookkeeping untouched |
| B8 | Migrate container downloaded pnpm from the network on start (`corepack` cache missing for the runtime user) | `npm install -g pnpm@12.18.0` at build time |
| B9 | `samail restore` restored Stalwart objects as the superuser → "permission denied for table" at next start | Stalwart DB is dropped/recreated owned by `stalwart`, dump restored with `--role=stalwart --exit-on-error` |

Also changed: `NEXT_PUBLIC_API_URL` now defaults to same-origin (browser) with `API_INTERNAL_URL` for
server components, so the web image is domain-agnostic; `install.sh` (Docker-only orchestrator) and
`infra/scripts/samail` (status/logs/doctor/backup/update/reset-admin-password/restore) were added;
`docs/install.md` was rewritten against the code.

## 4. Verification evidence

All commands were run on this host; results are recorded in
[../release-checklist.md](../release-checklist.md#verified-executed-here-result-recorded).

- `pnpm typecheck` 7/7, `pnpm lint` 5/5, unit **135 tests**, integration **49/49** against real
  Postgres/Redis/Stalwart.
- Images: `samail/api:local` 2.51 GB, `samail/web:local` 540 MB.
- `install.sh` brought up the isolated `samail-prod` stack: seed → stalwart (healthy) → init (listener
  + webhook created) → restart (healthy) → migrate (exit 0) → api/web healthy → Caddy TLS (internal CA).
- Acceptance flow over HTTPS: setup-token 401/201/409, login, project, domain with 6 DNS records,
  two mailboxes, API key, send → **DELIVERED**, message retrieved over **IMAPS**.
- Restart persistence: Docker Desktop restart preserved users, domain, mailboxes and message.
- Backup → restore: marker project created after the snapshot disappeared; original data, login and
  IMAP access survived; Stalwart healthy afterwards.

## 5. Deviations and decisions

| Decision | Reason |
| --- | --- |
| Access tokens are validated against the DB on every request | Gate D asks for immediate invalidation on logout/disable; the extra query is cheap at this scale |
| MEMBER cannot read mailbox content | Project membership alone must not grant it; MEMBERs use mailbox credentials. Documented in install/mail-client docs |
| `APP_DOMAIN=localhost` for the prod verification run | No public DNS here; Caddy's internal CA is the documented air-gapped path. ACME issuance stays unverified |
| API image kept at 2.51 GB | Deployment correctness precedes size; the reduction path (`pnpm deploy` + explicit `prisma generate`) needs its own build validation |

## 6. Remaining gaps and blockers

See the release checklist for the authoritative list. Summary: public ACME/DNS/PTR and Internet
deliverability are **blocked** on a public host; GitHub Actions is **unrun**; the browser suite was not
re-pointed at the production stack; `samail update` and `samail reset-admin-password` were executed
on the isolated stack and passed; drafts, full-thread view and edge rate limiting remain unimplemented; the API image is still
large.

## 7. Commands

```bash
# install / manage (Docker host only)
bash infra/scripts/setup.sh
bash infra/scripts/install.sh --build
infra/scripts/samail status|doctor|backup|update
infra/scripts/samail restore <backup-dir> --yes

# verify locally
pnpm typecheck && pnpm lint && pnpm test
cd apps/api && pnpm test:integration
```
