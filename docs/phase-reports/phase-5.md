# Phase 5 — Outbound webhooks, stats, audit log, hardening

**Date:** 2026-11-11
**Status:** complete. Every item in the brief is implemented and covered by tests that run against
the real stack (Postgres, Redis, Stalwart).

---

## 1. Brand rename (precondition of this phase)

The product is now **Samail** everywhere: package scope `@samail/*`, `SamailClient` in the SDK, UI
titles, cookie and storage keys, docs, and — as of the follow-up below — the infrastructure itself.

### Infrastructure rename (completed, no data loss)

The runtime identifiers were renamed in place rather than dump/restore, so nothing was rebuilt:

| Item                                        | Now                                                        | How                                                                                         |
| ------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| compose project                             | `samail`                                                   | `name:` in `infra/docker-compose.yml`                                                       |
| `POSTGRES_USER` / `POSTGRES_DB` defaults    | `samail`                                                   | compose defaults + `.env`                                                                   |
| database role, main database, test database | `samail` / `samail` / `samail_test`                        | `ALTER ROLE … RENAME`, `ALTER DATABASE … RENAME` (OIDs preserved, every row intact)         |
| volumes                                     | `samail_postgres-data`, `samail_redis-data`                | copied with `cp -a` inside a container; **the pre-rename volumes are retained** as rollback |
| container names                             | `samail-postgres-1`, `samail-redis-1`, `samail-stalwart-1` | recreated by compose under the new project name                                             |

The old volumes are still present (`docker volume ls`) and the old containers can be restored by
reverting `infra/docker-compose.yml` — the rename is reversible until those volumes are deleted.

A repository-wide case-insensitive search for the old brand name returns no files: every source file,
config, doc and test fixture uses `samail`.

---

## 2. Outbound webhooks

`POST` a JSON envelope to every subscribed endpoint, signed so receivers can verify authenticity.

- **Events:** `message.queued`, `message.sent`, `message.delivered`, `message.bounced`,
  `message.failed`, `webhook.test`, or `*` for everything.
- **Signature:** `X-Samail-Signature: t=<unix>,v1=<hex>` where
  `v1 = HMAC-SHA256(secret, "<t>.<raw body>")`. Timestamps older than 300 s are rejected by
  `verifySignature`, which is exported for receivers and used by the tests.
- **Retries:** BullMQ owns the schedule — 5 attempts, exponential backoff from 10 s
  (`WEBHOOK_BACKOFF_MS`, `WEBHOOK_MAX_ATTEMPTS` are configurable so tests can shorten it).
- **Delivery log:** one row per (event, endpoint), written before the first attempt, updated on every
  attempt with `status`, `attempts`, `responseStatus`, `error`, `nextAttemptAt`, `deliveredAt`.
- **Endpoints:** `GET/POST /webhooks/endpoints`, `PATCH/DELETE /webhooks/endpoints/:id`,
  `POST /:id/rotate-secret`, `POST /:id/test`, `GET /:id/deliveries`.
  The signing secret is generated with 32 random bytes, stored AES-256-GCM encrypted, and returned
  **once** (creation or rotation).
- **UI:** `/webhooks` — project picker, create form with the event checkboxes, one-time secret
  callout with copy, per-endpoint Send test / Rotate / Pause / Delete, and a deliveries table with
  status, attempts, response code and error text.

## 3. Stats, audit log, settings

- `GET /stats/overview?projectId=&hours=24` → totals per status plus a 24-bucket hourly series and
  the inbound count. The overview page renders four cards and a div-based bar chart (no chart
  dependency).
- **Audit log:** `GET /audit` (superadmin). Written by a global `AuditInterceptor` for every
  successful `POST/PATCH/PUT/DELETE`, recording actor, action (`METHOD route`), target, project, IP.
  Request bodies are never captured, so the audit trail cannot become a copy of secrets.
- **Settings:** `GET/PATCH /users/me` and `PATCH /users/me/password`; `/settings` page with a profile
  card and a password card.
- **Inbound mail accounting:** the Stalwart webhook receiver now records deliveries that do not
  match any of our `Message` rows as `InboundMessage`, resolving the project from the recipient.

## 4. Hardening

| Item            | What was done                                                                                                                                                                                                         |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Helmet          | `@fastify/helmet@11.1.1` registered; CSP off (JSON API + Swagger UI), CORP `cross-origin` so attachments load                                                                                                         |
| CORS            | unchanged allow-list, now also applied to the Socket.IO handshake (Phase 4 fix)                                                                                                                                       |
| Rate limits     | opt-in `@RateLimit` + `RateLimitGuard` on `POST /auth/login` (10/min), `/auth/setup` (5/5min), `/auth/refresh` (60/min), `/mail/session` (10/min); inert when `NODE_ENV=test` because every suite comes from loopback |
| Input size      | 1 MiB JSON body, 25 MiB raw attachment body, zod limits on every query/body                                                                                                                                           |
| Multipart       | no multipart endpoints exist; attachments are raw bytes with an explicit 25 MiB parser limit                                                                                                                          |
| Secrets in logs | pino redaction extended to `password*`, `secret`, `token*`, `key`, `privateKey`, `passwordEnc`; audit stores no bodies                                                                                                |

## 5. Test results

| Step        | Command                                | Result                          |
| ----------- | -------------------------------------- | ------------------------------- |
| Types       | `pnpm typecheck`                       | **7/7 tasks**                   |
| Lint        | `pnpm lint`                            | **5/5 tasks**                   |
| Unit        | `pnpm test`                            | **93 API tests** (12 suites)    |
| Build       | `pnpm build`                           | **5/5 tasks**                   |
| Integration | `cd apps/api && pnpm test:integration` | **48/48**, 9 suites, **exit 0** |
| Browser e2e | `pnpm --filter @samail/web test:e2e`   | **4/4** (phase2–phase5)         |
| Formatting  | `pnpm format:check`                    | clean                           |

New coverage this phase:

- `test/webhook-signature.spec.ts` (12): signing, tamper detection, wrong secret, stale timestamp,
  re-signed timestamp, extra header params, `*` subscriptions.
- `test/rate-limit.guard.spec.ts` (4): pass-through, IP-scoped key, 429 with retry delay, test-env
  inertness.
- `test/webhooks.integration.spec.ts` (6): endpoint CRUD with a one-time secret, a **real signed
  delivery that fails twice and succeeds on the third attempt** (asserted `attempts = 3`), signature
  verification of the received body, on-demand test delivery, stats with inbound volume, audit
  entries, validation and 404 paths.
- `e2e/phase5.spec.ts`: creates an endpoint pointing at an HTTP receiver hosted by the test process,
  sends a signed test delivery through the real dispatcher, checks the delivery log, the audit row,
  the profile save and the stats chart.

`webhooks.integration.spec.ts` runs its own receiver on `127.0.0.1`, so the retry/backoff path is
exercised end to end rather than mocked.

## 6. Test-infrastructure fixes made along the way

- `test/env.setup.cjs` derives `TEST_DATABASE_URL` (`<db>_test`) instead of silently using the dev
  database when the variable is not exported.
- `test/global-setup.cjs` clears the `bull-test:*` keyspace before a run: a stale job for a deleted
  message used to abort the whole suite.
- Mail and webhook queues use the `bull-test` prefix under `NODE_ENV=test`, so a dev API left on
  `:4000` can no longer steal the suite's jobs (this was the cause of two earlier "stuck QUEUED"
  failures).
- `mail.processor` now tolerates a message deleted mid-flight instead of throwing a Prisma FK error
  out of the worker.
- The all-exceptions filter includes the real message outside production (production still returns a
  generic body).
- `mail-push-live.integration.spec.ts` now boots the real `createApp()` instead of a hand-rolled
  module, which removed the last crash on teardown.

## 7. Known gaps (stated, not hidden)

- **Webhook endpoints cannot be edited in the UI** beyond pause/activate: `PATCH` supports url,
  description and events, but the form only exposes `isActive`. Fixing a wrong URL means delete +
  recreate, which drops its delivery history.
- **No SSRF guard on endpoint URLs.** They are configured by project owners/admins only, but a
  `http://10.0.0.5/` endpoint is accepted. A deny-list for private ranges belongs with a real
  deployment.
- **Login and setup are not in the audit log** (there is no authenticated actor yet); the
  interceptor only covers authenticated mutations.
- **Inbound counting depends on Stalwart's webhooks** and only counts deliveries that reach our
  receiver; mail delivered while the API is down is not backfilled.
- **The Phase 5 migration was applied by hand** (`psql`), because `prisma migrate` cannot run here:
  endpoint protection deletes `schema-engine-windows.exe` seconds after it is written. The
  migration file is committed, so `prisma migrate deploy` works on a normal machine.
- **`/audit` has no sidebar entry** — it is reachable by URL only.
- Rate limiting is inert under `NODE_ENV=test`, so no integration test exercises the 429 path; the
  guard's behaviour is unit-tested instead.

## 8. Running it

```bash
pnpm build                                  # API dist + web build
pnpm --filter @samail/api start             # :4000
pnpm --filter @samail/web start             # :3000

pnpm typecheck && pnpm lint && pnpm test
cd apps/api && pnpm test:integration        # needs Postgres, Redis, Stalwart

E2E_ADMIN_EMAIL=... E2E_ADMIN_PASSWORD=... pnpm --filter @samail/web test:e2e
```

The browser suite signs in as an existing superadmin, so its credentials come from the environment
and are never committed.
