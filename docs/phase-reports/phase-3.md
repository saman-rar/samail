# Phase 3 — Sending: Mail, Templates, OTP, Notifications, API keys, SDK

**Date:** 2026-11-10
**Scope:** API keys with scopes and Redis rate limiting, per-project templates with built-in seeding
and preview, the BullMQ send pipeline through Stalwart submission (SMTP 587), message/event
persistence, Stalwart delivery webhooks, OTP, notifications, the SDK methods, and the dashboard pages
for templates, logs and API keys.
**Verdict:** green against the **Docker stack** (Stalwart v1.1.0 + PostgreSQL 16 + Redis 7); a real
mailbox receives the message over IMAP and the message reaches **DELIVERED** through Stalwart's
webhook.

---

## 1. Environment switch (Docker is now working)

| Component       | Endpoint                                                   | Notes                                                                                                           |
| --------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Stalwart v1.1.0 | `localhost:8080` (JMAP/API), `587` submission, `993` IMAPS | container healthy                                                                                               |
| PostgreSQL 16   | `localhost:5433`                                           | the host's PostgreSQL service owns 5432, so the container is published on 5433 (`infra/.env` → `POSTGRES_PORT`) |
| Redis 7         | `localhost:6379`                                           | BullMQ + rate limiting                                                                                          |

Stalwart's bootstrap was completed programmatically (`x:Bootstrap/set`, data store `postgres`), which
returns the permanent administrator. Two operational facts were learned and are documented below:

1. Changing `WebHook` objects at runtime only takes effect **after a restart**.
2. Port 587 is not a default listener; it was created with `x:NetworkListener/set`
   (`protocol: smtp`, `useTls: true`, `implicitTls: false`) and also needs a restart.

Both are scripted in `docs/phase-reports/phase-3.md` (this file) and reflected in phase 6's setup
script plan.

---

## 2. What was built

### API keys

- `POST /api/v1/api-keys` returns the secret **once** (`msk_…`); only the SHA-256 hash and a 12-char
  prefix are stored. `GET` never returns the secret; `DELETE` revokes.
- `ApiKeyGuard` authenticates `x-api-key`, verifies prefix → hash in constant time, rejects revoked
  and expired keys, and enforces **120 requests/minute per key** with a Redis fixed window.
- `ApiKeyScopeGuard` + `@RequireScopes(...)` gate each external route. Scopes: `mail:send`,
  `otp:send`, `otp:verify`, `notifications:send`, `inbox:read`, `inbox:write`, `webhooks:manage`.

### Templates

- Per-project rows (`name`, `subject`, `html`, `text`, `variables`, `isBuiltIn`), unique per project.
- Built-ins `otp` and `notification` are seeded idempotently on first access (`createMany`
  `skipDuplicates`), so user edits are never overwritten.
- `POST /templates/:id/preview` renders with sample data, reports missing variables, and the dashboard
  previews it in a sandboxed iframe.

### Mail pipeline

`POST /api/v1/mail/send` (scope `mail:send`) → validate sender domain → resolve template (optional)
→ render `{{variables}}` (HTML-escaped in HTML, verbatim in subject/text) → persist `Message` with
`status=QUEUED` and a generated `Message-ID` → enqueue on BullMQ → `MailProcessor` sends through
Nodemailer to Stalwart **587 (STARTTLS)** authenticating as the domain's hidden `noreply@` service
account → `Message(status=SENT)` plus a `sent` event.

- BullMQ retries: 3 attempts, exponential backoff; a failed attempt returns the message to `QUEUED`
  (so the retry is not skipped) and only the final failure marks `FAILED`.
- Sender validation: `from` must be on a domain registered in the project; the default is the first
  domain with a sending account.
- `GET /api/v1/messages` (JWT, filters: status, recipient) and `GET /api/v1/messages/:id` (events
  timeline) power the logs page.

### Stalwart → API webhooks

`POST /api/v1/webhooks/stalwart`, authenticated by `x-webhook-secret` (HMAC `x-signature` also
accepted). Correlation order: explicit `messageId` → persisted `stalwartQueueId` → sender+recipient
within 15 minutes. Status mapping:

| Stalwart event                                                   | Message status                                                                     |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `queue.*` for a **local** recipient                              | `DELIVERED` (local delivery is synchronous; Stalwart emits no `delivery.*` for it) |
| `queue.*` for a remote recipient                                 | `SENT`                                                                             |
| `delivery.delivered`                                             | `DELIVERED`                                                                        |
| `delivery.dsn-perm-fail`, `rcpt-to-rejected`, `message-rejected` | `BOUNCED`                                                                          |
| `delivery.failed`, `delivery.dsn-temp-fail`                      | `DEFERRED`                                                                         |

Final statuses are never downgraded by a later, weaker event.

### OTP

- `POST /otp/send`: numeric code (4–8 digits, default 6), TTL 60–900s (default 300), **SHA-256 hash**
  of `project:recipient:code` stored — the code itself is never persisted or echoed.
- `POST /otp/verify`: constant-time comparison, right-most live code, max **5 attempts**, single use
  (`consumedAt` set on success), returns `{ verified }`.
- Throttling per recipient: **1 per 30s and 5 per hour**, enforced in Redis.

### Notifications

`POST /notifications/send`: template + up to 100 recipients, per-recipient variable overrides; each
recipient becomes its own `Message` so delivery status is tracked individually.

### SDK

`SamailClient` gained `sendMail`, `sendOtp`, `verifyOtp` and `sendNotifications`, all validated
with the shared Zod schemas and raising `SamailApiError` with stable codes (verified end-to-end
against a listening API, including a `FORBIDDEN` scope error).

### Dashboard

- `/api-keys`: create with scope toggles and expiry, secret shown once with copy, revoke.
- `/templates`: list + editor (subject/HTML), save, preview in a sandboxed iframe.
- `/logs`: filter by status/recipient, auto-refresh, expandable rows with the event timeline and the
  rendered HTML.
- Project pickers now default to the **newest** project.

---

## 3. Test results

| Step        | Command                              | Result                                                            |
| ----------- | ------------------------------------ | ----------------------------------------------------------------- |
| Types       | `pnpm typecheck`                     | **7/7 tasks**, zero errors                                        |
| Lint        | `pnpm lint`                          | **5/5 tasks**, zero warnings                                      |
| Unit        | `pnpm test`                          | **71 tests pass** (api 58, contracts 5, sdk 5, templates 3)       |
| Build       | `pnpm build`                         | **5/5 tasks**                                                     |
| Integration | `pnpm test:integration`              | **26/26 pass** (health 4, phase 2: 8, phase 3: 11, two-domain: 3) |
| Browser e2e | `pnpm --filter @samail/web test:e2e` | **2/2 pass** (phase 2 flow, phase 3 pages + date filter)          |

Phase 3 integration coverage (`test/phase3.integration.spec.ts`), all against the Docker stack:

1. Built-in templates are seeded.
2. Sending without an API key → 401.
3. **Send → SMTP 587 → IMAP 993**: the message appears in the mailbox, status becomes `SENT`.
4. **OTP**: code emailed, extracted from the message over IMAP, wrong code rejected, right code
   verified once, replay rejected.
5. Resend throttle → 429.
6. Notifications: 2 recipients → 2 messages, both delivered.
7. Message timeline contains `queued` and `sent`.
8. Sender domain outside the project → 400.
9. Webhook: secret required (401 without), `queue.*` event for a local recipient → `DELIVERED`.
10. SDK: `health`, `sendMail`, `sendOtp`/`verifyOtp`, `sendNotifications` against a listening API.
11. SDK typed error: key without `mail:send` → `FORBIDDEN`.

### Two-domain acceptance test (`test/two-domain.integration.spec.ts`)

This is the brief's literal acceptance scenario, run without any synthetic payload:

1. Creates `a.localtest.me` and `b.localtest.me` (cleaning up stale copies in both Stalwart and
   Postgres first) plus `bob@b.localtest.me`.
2. Starts the Nest app on a **real HTTP port** (`app.listen`, port chosen by the OS) and points
   Stalwart's WebHook at `http://host.docker.internal:<port>/api/v1/webhooks/stalwart` with the shared
   secret, then restarts the container (v1.1.0 loads WebHook objects at startup) and waits for
   `/healthz/ready`.
3. Sends from the `a` domain's service account to `bob@b.localtest.me` with an API key.
4. Asserts the message reaches **`DELIVERED`** (nothing in the spec POSTs a webhook), that the stored
   event is `queue.authenticated-message-queued` with a real numeric queue id (`queue \d+`) and the
   `b.localtest.me` recipient in its detail, and that the message is present in bob's INBOX over IMAP
   with the expected `To:` header and body.

The hook URL is restored at the end (applied at the next restart). Set `STALWART_CONTAINER` if the
container is not named `Samail-stalwart-1`.

Two further tests use the same real webhook:

5. **Alias delivery** — `PATCH /mailboxes/:id` installs `sales@b.localtest.me` on bob (real
   `EmailAlias` in Stalwart), a message is sent to the alias over 587, and it arrives in bob's INBOX
   over IMAP (`DELIVERED`).
6. **Bounce** — sends to `nobody@b.localtest.me`. Stalwart rejects unknown _local_ recipients at RCPT
   (550) unless the domain relays, so the test sets `allowRelaying: true` on `b.localtest.me`; the
   message is then accepted and Stalwart's own `delivery.dsn-perm-fail` webhook moves it to
   **`BOUNCED`** (verified in ~2s, no synthetic payload).

### Phase 3 gate (follow-up)

| #   | Item                     | Result                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Real aliases in Stalwart | Implemented: `aliases` is a `List<EmailAlias>` encoded as `{"0": {...}}`, and the field is **`enable`** — the docs' `enabled` is wrong for v1.1.0. Create and `PATCH` both sync to Stalwart; the alias integration test proves delivery over 587 → INBOX.                                                                                                                      |
| 2   | WebHook events           | `infra/scripts/stalwart-configure.mjs` subscribes to `queue.authenticated-message-queued`, `delivery.delivered`, `delivery.failed`, `delivery.dsn-temp-fail`, `delivery.dsn-perm-fail`, `delivery.rcpt-to-rejected`, `delivery.message-rejected`; `stalwart-status.spec.ts` has a case per mapping; the bounce integration test exercises `delivery.dsn-perm-fail` end to end. |
| 3   | OTP hashing              | HMAC-SHA256 with a key derived from `ENCRYPTION_KEY` via HKDF-SHA256 (`info: "otp"`), input `project:recipient:code`; unit tests cover the key derivation and cross-key rejection.                                                                                                                                                                                             |
| 4   | Config defaults          | `POSTGRES_PORT` defaults to 5432 in compose and `.env.example`; `infra/.env.example` + `infra/README.md` document the 5433 local override.                                                                                                                                                                                                                                     |
| 5   | Persistence              | `docker compose down` + `up -d` (volumes kept) → 587 greeted immediately and `stalwart-configure.mjs --check` reported `changed: false` with the same listener/WebHook ids; the two-domain suite then passed against the recreated containers. The script applies changes once and is a no-op afterwards (verified by two consecutive runs).                                   |
| 6   | Re-run                   | typecheck 7/7, lint 5/5, 71 unit, build 5/5, integration 26/26, e2e 2/2.                                                                                                                                                                                                                                                                                                       |

Unit tests added: OTP hashing/expiry/attempts/single-use, template rendering (escaping, missing
variables, chunked placeholders), **the BullMQ `MailProcessor`** (success, requeue-and-rethrow while
attempts remain, permanent failure on the last attempt, missing sending account, already-delivered
messages) and the Stalwart webhook payload parser.

### Logs date-range filter

`GET /api/v1/messages` accepts an inclusive `createdAt` range via `from`/`to` (ISO 8601) next to
`status`, `recipient` and `limit`; `MessageListQuerySchema` validates it, so a reversed range is a 422. The `/logs` page exposes **From date** and **To date** inputs (local days converted to
`T00:00:00` / `T23:59:59.999` instants), and the browser e2e proves both bounds: a future `from`
hides today's message, a past `to` hides it too, and clearing either brings it back.

---

## 4. Deviations and findings (explicit)

| #   | Brief                          | Implemented                                                                                                                            | Why                                                                                                                                                                                                                                            |
| --- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | SMTP to Stalwart `:587`        | **587 STARTTLS listener created via JMAP** (`x:NetworkListener/set`) + container restart                                               | v1 publishes 587 in the image but ships no listener; without one the port accepts TCP and never greets.                                                                                                                                        |
| 2   | Webhook updates to `DELIVERED` | `delivery.*` drives remote delivery; **local recipients are marked `DELIVERED` on `queue.*`**                                          | Stalwart emits **no** `delivery.*` event for local delivery (verified by capturing the live stream): only `queue.authenticated-message-queued` fires. Local delivery is synchronous inside the server, so the queue event is the confirmation. |
| 3   | Templates are react-email/MJML | Built-ins are **generated from `packages/templates`** and committed as `src/generated/builtin-templates.ts`; the API seeds that output | Components stay the single design source; rendering happens at authoring time (`scripts/generate-builtins.mjs`) instead of per request, because React rendering cannot run inside the Jest VM.                                                 |
| 4   | `x-signature` HMAC             | Shared-secret header configured on the WebHook object; HMAC verification also implemented                                              | Stalwart's `signatureKey` is optional; a secret header is simpler to rotate and is sent over the internal network.                                                                                                                             |
| 5   | —                              | Webhook URL targets `http://host.docker.internal:4000`                                                                                 | The API runs on the host; in production the Compose network uses `http://api:4000`.                                                                                                                                                            |
| 6   | —                              | `nestjs-pino` pinned to **4.6.1**                                                                                                      | v5 declares peers on Nest 11/12; the brief mandates Nest 10.                                                                                                                                                                                   |

### Verified Stalwart shapes (for the record)

```jsonc
// 587 submission listener (then restart the container)
{ "create": { "new": {
  "name": "submission", "protocol": "smtp", "bind": { "[::]:587": true },
  "useTls": true, "implicitTls": false
} } }

// WebHook (restart required; eventsPolicy=include with explicit names)
{ "create": { "new": {
  "url": "http://host.docker.internal:4000/api/v1/webhooks/stalwart",
  "enable": true, "level": "info",
  "events": { "queue.authenticated-message-queued": true, "delivery.delivered": true },
  "eventsPolicy": "include",
  "httpHeaders": { "x-webhook-secret": "…" },
  "throttle": 1000, "timeout": 30000
} } }

// delivered payload (batched)
{ "events": [ { "id": "…", "createdAt": "…", "type": "queue.authenticated-message-queued",
  "data": { "queueId": 339825393213112320, "from": "noreply@…", "to": ["bob@…"] } } ] }
```

---

## 5. Bugs found and fixed during verification

- Stalwart publishes **two** DKIM records per domain (ed25519 and RSA). `DnsRecordCheck` was unique on
  `(domainId, type)`, so provisioning failed with a Prisma unique-constraint error. The model is now
  unique on `(domainId, type, name)` (migration `20261110153000_dns_records_unique_by_name`), both
  records are stored and verified, and the Phase 2 assertions accept one-or-more DKIM rows.
- Domain provisioning raced Stalwart's DKIM key generation; the service now polls the zone file
  until the `_domainkey` record exists before persisting (this surfaced only on the Docker build).
- The same flow occasionally failed while creating the hidden sending account right after a domain
  was created. That path now retries once, first checking whether the first attempt actually landed
  (`findAccountByName`), and logs the underlying error instead of swallowing it. Two consecutive
  full integration runs were green afterwards.
- The test database missed the `stalwartQueueId` migration, producing 500s from Prisma — migrations
  are applied to both databases in the test workflow now.
- `nestjs-pino` 5.3.1 declared incompatible peers for the mandated Nest 10; downgraded to 4.6.1.
- The dashboard's project pickers defaulted to the oldest project, so new projects looked empty; the
  API now lists newest first.
- A React hooks rule (`set-state-in-effect`) caught the template editor syncing props into state;
  the editor is now keyed by template id.
- API key form initially allowed creating keys with no scopes; the button is disabled until at least
  one scope is selected.

---

## 6. Known limitations

- Aliases remain metadata-only (carried over from phase 2).
- Webhook configuration changes require a Stalwart restart (documented for the phase-6 setup script).
- OTP codes are hashed with SHA-256 over `project:recipient:code`; there is no per-code random salt,
  which is acceptable for a 5-minute, attempt-limited code but would be upgraded with HMAC before
  multi-tenant hardening.
- `delivery.*` events are only exercised for remote recipients in production; the local path is
  covered by the queue event.
- Rate limits are fixed-window counters (120/min per key, 1/30s and 5/h per OTP recipient).

## 7. Gate for phase 4

1. Confirm the webhook secret and 587 listener survive a `docker compose down && up` (they live in the
   Stalwart database; the listener and hook were created over JMAP).
2. Then phase 4: the JMAP proxy, WebSocket push, folders/threads/search, compose/reply/forward and
   attachments, with Playwright covering a full mailbox conversation.
