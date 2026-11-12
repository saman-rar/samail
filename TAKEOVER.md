# TAKEOVER.md — Samail takeover audit

> **Status update (2026-11-12).** Blockers B1–B7 below were fixed and the production stack was run in
> isolation, including setup-token enforcement, domain/mailbox provisioning, a delivered message read
> over IMAPS, restart persistence and a backup→restore drill. Security gates A/B/C/D/F/H/I were closed
> and E was restricted. Evidence: [docs/release-checklist.md](docs/release-checklist.md) and
> [docs/phase-reports/phase-7-takeover.md](docs/phase-reports/phase-7-takeover.md). This file remains
> as the audit that started the takeover.

**Date:** 2026-11-11 · **Auditor:** takeover agent (handoff of 2026-11-11)
**Repo:** `mailstack/` on branch `main`, commit `b2faa6e` ("initial commit: phase 3 finished").
**Uncommitted work:** phases 4–6 exist only as working-tree changes + untracked files (≈150 modified, ≈60 untracked). Nothing since phase 3 is committed. **First safe action for the user: commit this tree** (I will propose it before any risky operation; it is not my call to rewrite history).

---

## 1. Actual current state (verified by inspection)

### Repository
- Brand rename to **Samail / `@samail/*`** is complete in source, configs, docs (phase-5 report §1; spot-checked manifests, compose, Caddyfile).
- Monorepo: pnpm 12.18 / turbo 2.11 / Node ≥20.19 (engines), lockfile present and consistent with the manifests I read.
- 7 Prisma migrations, 21 models/enums — matches the designed schema (User…InboundMessage, AuditEvent).
- Dev stack (`infra/docker-compose.yml`, project `samail`): postgres+redis published (5432/6379), Stalwart on fixed mail ports 25/465/587/143/993/4190/8080, bind mounts `./stalwart/etc` + `./stalwart/data`, volumes `samail_postgres-data` / `samail_redis-data` (old pre-rename volumes retained as rollback).
- Prod stack (`infra/docker-compose.prod.yml`, project `samail-prod`): postgres/redis internal, Caddy only HTTP entry, `migrate` one-shot service, volumes `samail_prod_*`.
- `infra/.env`, `infra/.env.prod`, `infra/.env.prod.local` exist on disk with real secrets, **gitignored** (`.gitignore` covers `.env*` with example exceptions). Never print or commit them.
- `infra/stalwart/etc/config.json` = dev wizard state with a **literal** DB secret.

### Execution environment (this Windows host)
- Docker Desktop 29.9.3 + Compose v5.7.0 (engine was down at takeover start; Desktop launched, takes minutes).
- Node 24.20 + pnpm 12.18 on host. Git available.
- **Known host quirk (phase-5 report §7):** Windows Defender deletes `schema-engine-windows.exe` seconds after Prisma writes it → `prisma migrate` unreliable on the host. The phase-5 migration (`20261111150000_phase5_webhooks_audit`) was applied **by hand via psql** on the dev DB; the migration file is committed. Migrations must therefore be executed inside Linux containers (prod `migrate` service) or with a Defender exclusion — decide before running migration tests.
- Dev stack currently DOWN (Docker Desktop was off). Its data survives in named volumes.

### Answers to the handoff's open questions (§4/§7A/§7C)
1. **Migrate service contradiction resolved:** `apps/api/Dockerfile` runtime stage is `FROM build` — the runtime image **does** contain pnpm, dev deps and the Prisma CLI (hence 2.51 GB). `pnpm --filter @samail/api db:deploy` in the `migrate` service therefore works. The phase-6 report's claim that this "keeps pnpm and the Prisma CLI out of the runtime image" is **wrong as stated**; only the API's *entrypoint* avoids them.
2. **BullMQ workers run inside the API process** (`mail.processor.ts` instantiates `Worker` on boot; outbound-webhooks likewise). No separate worker service exists in dev or prod — coherent, no duplication. Horizontal scaling would double-process (documented in phase-4 report §4).
3. **`NEXT_PUBLIC_API_URL`** defaults to `http://localhost:4000` in `apps/web/src/lib/api-client.ts` (build-arg baked in prod compose as `https://$APP_DOMAIN`) — web images are **domain-specific**; same-origin `/api/v1` fallback is not implemented (handoff §7B wants it).

## 2. Verified vs report-only

| Capability | Status |
| --- | --- |
| Phases 1–5 tests (unit 93, integration 48, e2e 4 specs) | **Reported green**, not re-run yet by me |
| API/web images build + run individually vs live stack | **Reported** (phase-6 §2) |
| Full `samail-prod` compose orchestration | **NOT run** (report admits) |
| `migrate` service execution | **NOT run** |
| Caddy/ACME public TLS | **NOT run** (needs public DNS/ports) |
| GitHub Actions workflow | **Parsed only, never executed** |
| Security gates A–I (handoff §6) | Under audit; phase-5 report already admits: **webhook SSRF guard missing**, drafts not persisted, no thread view, rate-limit 429 not integration-tested, setup-token protection unverified |

## 3. Open blockers found by this audit (beyond the handoff's list)

| # | Blocker | Evidence | Impact |
| --- | --- | --- | --- |
| B1 | **Dev/prod Stalwart bind-mount collision**: prod mounts the same `./stalwart/etc` + `./stalwart/data` as dev | `docker-compose.prod.yml` `stalwart.volumes` | Running prod from this checkout attaches prod Stalwart to **dev config/state** — dev's literal DB secret breaks prod auth; repeats the "replaced dev containers" incident class in a new form |
| B2 | **Prod Stalwart bootstrap is manual/undeclared**: nothing places a `config.json` on fresh prod; the wizard path violates the non-programmer requirement | `config.example.json` is declarative (env-var secret, supported per vendored v1.1.0 source) but unused by compose/setup.sh | Fresh prod install either shows the Stalwart wizard (UX violation) or fails DB auth |
| B3 | **Nothing runs `stalwart-configure.mjs` in prod**: the 587 listener + delivery webhook are created by a host script (CI/dev only) | grep: no API-side listener creation; prod compose has no such step | Prod transactional sending (SMTP 587) and DELIVERED/BOUNCED status updates would **not work** |
| B4 | **`setup.sh --force` regenerates `ENCRYPTION_KEY`** (and all secrets) on rerun | `setup.sh` `hex 32` unconditionally | Rotating the key silently bricks every encrypted mailbox password/DKIM key — handoff §7E explicitly forbids |
| B5 | **Leftover `01-stalwart-db.sql`** still in postgres init dir alongside the `.sh` | sorts after `.sh`, guards make it a no-op today | If the `.sh` ever fails/removed, prod Stalwart role password silently becomes `stalwart` |
| B6 | Mail-port collision dev vs prod (25/465/587/993/4190 fixed in dev; prod overridable) | compose files | Isolated prod test needs env port overrides (prod supports them) — plan it, don't discover it |
| B7 | Phase-5 migration applied by hand on dev DB — `_prisma_migrations` bookkeeping must be verified before upgrade tests | phase-5 §7 | Migration history may disagree with actual schema |

## 4. Files/components to change (planned)

1. `infra/docker-compose.prod.yml` — separate Stalwart etc/data (named volumes `samail_prod_stalwart-etc/-data`), declarative config bootstrap (B1/B2), a `stalwart-init` step for listener+webhook (B3), keep `migrate`.
2. `infra/scripts/setup.sh` — never regenerate existing secrets on `--force`; preserve `ENCRYPTION_KEY` above all (B4); add `doctor`/`status`/`backup`/`update`/`reset-admin-password` management entry point (handoff §7E).
3. `infra/postgres/init/` — delete `01-stalwart-db.sql` (B5).
4. `apps/web/src/lib/api-client.ts` + web Dockerfile/compose — same-origin `/api/v1` default so images are domain-agnostic (§7B).
5. Security gates per audit: SSRF guard for outbound webhook URLs (registration + delivery), plus whatever the running security audit confirms missing.
6. Docs update after changes; release checklist with VERIFIED / IMPLEMENTED-BUT-UNVERIFIED / BLOCKED / NOT-IMPLEMENTED.

## 5. Ordered verification plan

1. Re-run baseline suites locally once Docker is up: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`, integration (48), e2e (4) — establishes the working tree is actually green.
2. Verify dev DB migration bookkeeping (`_prisma_migrations` vs committed files) read-only via psql in the postgres container.
3. Fix B1–B5 (+B6 plan), then **isolated prod run**: dedicated project name, overridden ports, empty volumes → migrate → api/web/caddy (local_certs) → health, wizard-protected setup, admin login, two-domain local delivery, IMAP check.
4. Fresh-volume vs upgrade-path migration tests per handoff §7A (empty DB → all migrations; snapshot DB → upgrade → data preserved; failure → dependents not ready).
5. Browser e2e against the prod compose stack (at least the core flows), then negative security tests (SSRF, authz, HTML content, 429, token revocation).
6. Backup/restore drill into isolated volumes; admin password recovery.
7. CI: run locally-equivalent commands; mark GitHub execution pending unless credentials/access exist.
8. Only then: image size optimization (pnpm deploy + explicit prisma generate), re-verify boot.

## 6. Data-preservation rules for this takeover

- Dev volumes `samail_postgres-data`/`samail_redis-data` and the retained pre-rename volumes are **user data**: no `down -v`, no prune, no `migrate reset`, no destructive SQL.
- All prod tests use new `samail_prod_*` volumes or throwaway projects; nothing touches dev volumes.
- `infra/.env*` are never printed, diffed in chat, or committed.
- The giant uncommitted working tree gets committed (or at least stashed safely) **before** any operation that could touch it.
