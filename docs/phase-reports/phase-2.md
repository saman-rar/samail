# Phase 2 — Auth, Projects, Domains, Mailboxes

**Date:** 2026-11-10
**Scope:** first-run setup, dashboard auth (JWT + refresh cookie), users & roles, projects & members,
the typed Stalwart client, domains (DKIM + DNS records + live verification), mailboxes (real
IMAP/SMTP accounts, quotas, password reset), and the dashboard pages for all of it.
**Verdict:** phase 2 is green end-to-end against **real PostgreSQL and a real Stalwart v1.1.0
server**, including an IMAP login with a mailbox created through the API.

---

## 1. What was built

### Authentication & users

| Endpoint                                            | Behaviour                                                              |
| --------------------------------------------------- | ---------------------------------------------------------------------- |
| `GET /api/v1/setup/status`                          | `{ requiresSetup }` — true until a SUPERADMIN exists (public)          |
| `POST /api/v1/setup`                                | Creates the first SUPERADMIN and signs them in (409 afterwards)        |
| `POST /api/v1/auth/login`                           | argon2id verification, access token (15 min) + refresh cookie (7 days) |
| `POST /api/v1/auth/refresh`                         | Rotates the httpOnly refresh cookie into a new access token            |
| `POST /api/v1/auth/logout`                          | Bumps `User.tokenVersion`, clearing the cookie                         |
| `GET /api/v1/auth/me`                               | Current profile                                                        |
| `GET/POST /api/v1/users`, `PATCH /api/v1/users/:id` | Admin-only directory; role/activation changes require SUPERADMIN       |
| `PATCH /api/v1/users/me/password`                   | Verifies the current password, bumps tokenVersion                      |

- `JwtAuthGuard` runs globally; `@Public()` opts out (health, setup, login, refresh).
- `RolesGuard` enforces `@Roles(...)`; `CurrentUser` injects the verified principal.
- Refresh tokens are JWTs carrying `tokenVersion`; logout and password changes revoke them without
  an extra table.
- Password hashing: argon2id, 19 MiB / t=2 / p=1 (OWASP baseline).

### Projects (tenant boundary)

CRUD plus membership management, with role checks (`OWNER`/`ADMIN`/`MEMBER`). The creator becomes
`OWNER`; the last owner cannot be removed or demoted; slugs are generated and de-duplicated.
Cross-tenant access returns **404** (not 403) so project existence never leaks.

### Stalwart client

`StalwartClient` speaks Stalwart's JMAP management API (`POST /jmap/`, HTTP Basic, capability
`urn:stalwart:jmap`) and maps every failure to a `StalwartError` with kind, Stalwart error type and
offending properties. Methods: create/get/list/delete domain, create/get/delete account, update
account (description, quota, password), list DKIM signatures.

### Domains

- `POST /api/v1/domains` creates the domain in Stalwart, reads the **zone file Stalwart generates for
  it** (`dnsZoneFile`), creates a hidden `noreply@<domain>` service account (random 28-char password,
  encrypted at rest), and persists one `DnsRecordCheck` per required record (MX, SPF, DKIM, DMARC,
  plus the advisory PTR).
- `POST /api/v1/domains/:id/verify` refreshes the expected values from Stalwart, then performs **real
  DNS lookups** (`node:dns`: MX, TXT, A + PTR) and stores per-record status, actual value and
  timestamp. Domain status becomes `VERIFIED` only when MX, SPF, DKIM and DMARC all pass; PTR is
  advisory.
- `DELETE /api/v1/domains/:id` deletes the service account, the linked DKIM signatures and the domain
  in Stalwart, then the row (cascade to records). Refuses while mailboxes exist.
- A failed provisioning rolls the Stalwart domain back, so a half-created domain is never left behind.

### Mailboxes

- `POST /api/v1/mailboxes` creates a real Stalwart account (`@type: User`, local part + domain), sets
  the quota (`quotas.maxDiskQuota`, bytes), stores the password AES-256-GCM encrypted.
- `PATCH` updates display name, quota, aliases and active state; `POST /:id/password` resets the
  password; `DELETE` removes the Stalwart account and the row.
- Reserved local parts (`noreply`, `postmaster`, `abuse`, `hostmaster`) are rejected with 409.

### Dashboard

- `/setup`, `/login` (auth layout), session restore from the refresh cookie, client-side `AuthGate`,
  sign-out in the header.
- `/projects`: create + list with per-project domain/mailbox/member counts and deep links.
- `/domains`: project picker, add-domain form, per-domain DNS table (type, name, value, live status,
  copy buttons, found-vs-expected on failure), Verify and Delete.
- `/mailboxes`: project/domain pickers, create form (address, display name, quota, password), list
  with status, inline password reset and delete.
- Overview page now marks the project/domain/mailbox steps as ready and links to them.

---

## 2. Test results

| Step        | Command                                 | Result                                                      |
| ----------- | --------------------------------------- | ----------------------------------------------------------- |
| Types       | `pnpm typecheck`                        | **6/6 tasks**, zero errors                                  |
| Lint        | `pnpm lint`                             | **5/5 tasks**, zero warnings                                |
| Unit        | `pnpm test`                             | **32 tests pass** (api 19, contracts 5, sdk 5, templates 3) |
| Build       | `pnpm build`                            | **5/5 tasks**                                               |
| Integration | `pnpm test:integration`                 | **12/12 pass** against PostgreSQL 18 + Stalwart v1.1.0      |
| Browser e2e | `pnpm --filter @mailstack/web test:e2e` | **1/1 pass** (Chromium)                                     |

Integration coverage added in this phase (`test/phase2.integration.spec.ts`):
setup/login → profile → unauthenticated 401 → create project → create domain (asserts the five DNS
records and the DKIM public key) → create mailbox → **IMAP login on port 993 succeeds** → wrong
password is rejected → verify runs live DNS and records honest `FAILED` for a domain with no public
records → mailbox/domain/project deletion.

E2E coverage (`apps/web/e2e/phase2.spec.ts`): first-run setup (or login on a provisioned instance) →
overview shows `API: ok` → create project → add domain (asserts DKIM/DMARC/SPF rows) → create
mailbox and see it active.

---

## 3. Deviations from the brief (explicit)

| #   | Brief                                  | Implemented                                                                                                  | Why                                                                                                                                                                                                                                    |
| --- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | "generates DKIM (selector e.g. `ms1`)" | Stalwart's **automatic DKIM management**; selector is whatever Stalwart assigns (e.g. `v1-ed25519-20261110`) | Stalwart v1 creates and **rotates** DKIM keys itself. Generating our own keys would fight the rotation. We read the selector and public key from the domain's zone file, so DNS instructions stay correct after rotations.             |
| 2   | DNS records assembled by us            | Parsed from `Domain.dnsZoneFile` returned by Stalwart                                                        | The zone file is authoritative and already includes SPF `v=spf1 mx -all`, MX `10 <MAIL_HOSTNAME>`, DMARC `p=reject` and the current DKIM record.                                                                                       |
| 3   | Mailbox `isActive` flag                | Disabling rotates the Stalwart password to a random value; enabling restores the stored one                  | The v1 `Account` object has no `enable` property (verified: `invalidPatch: Invalid property enable`). The observable effect — IMAP/SMTP auth fails — is identical.                                                                     |
| 4   | Alias CRUD in Stalwart                 | Aliases are stored and returned by the API, but **not yet pushed to Stalwart**                               | Stalwart's `aliases` list encoding rejected every documented shape (`invalid key for object property`). Rather than guess, aliases remain metadata until the mail pipeline phase, when routing is implemented and testable end-to-end. |
| 5   | Service account for sending            | Created as a real Stalwart account `noreply@<domain>` with a random password, encrypted at rest              | Needed in phase 3 for SMTP submission; hidden from the mailbox list because mailboxes are DB-backed.                                                                                                                                   |
| 6   | Ports 587 / 143                        | Still not enabled                                                                                            | They require explicit `NetworkListener` objects; phase 3 (sending) will add the submission listener, phase 4 the IMAP one. Current listeners: 25, 443, 465, 993, 4190, 8080.                                                           |
| 7   | Admin REST API                         | JMAP `x:Domain/set`, `x:Account/set`, `x:DkimSignature/set`                                                  | That is Stalwart v1's management surface; `/api` 404s for CRUD.                                                                                                                                                                        |

### Verified Stalwart v1.1.0 request shapes (for the record)

```jsonc
// create domain
{ "create": { "d1": { "name": "example.com" } } }
// → created.d1.id ; Domain/get returns dnsZoneFile

// create mailbox (emailAddress is server-derived: name@domain)
{ "create": { "mb1": {
  "@type": "User", "name": "alice", "domainId": "<domainId>",
  "description": "Alice", "roles": { "@type": "User" },
  "credentials": { "0": { "@type": "Password", "secret": "…", "allowedIps": {}, "expiresAt": null } },
  "quotas": { "maxDiskQuota": 1073741824 }
} } }

// delete a domain: its DkimSignature objects must go first (objectIsLinked)
{ "destroy": ["<signatureId>"] } then { "destroy": ["<domainId>"] }
```

---

## 4. Bugs found and fixed during verification

- `JwtService` was not resolvable by the global guard — `AuthModule` now exports `JwtModule`.
- `/health` became protected when the global guard landed; it is now `@Public()`.
- The refresh cookie was scoped to `/api/v1/auth`, so the Next middleware could never see it and
  bounced `/overview` back to `/login`. Fixed with a non-sensitive `mailstack_session` hint cookie
  (path `/`, no secret) used only for routing.
- The login/setup pages gated on a server-side status probe and rendered a dead-end "API not
  reachable" alert; they now always render the form and surface real API errors on submit.
- Server-side API calls defaulted to `localhost`, which the Next server resolved to `::1` while the
  API binds `0.0.0.0`; the server-side default is now `127.0.0.1`.
- Domain deletion failed with `objectIsLinked` because of DKIM signatures; the client now deletes
  them first.
- E2E navigation clicks were ambiguous (sidebar + project card link names); scoped to the sidebar.

---

## 5. Known limitations

- Aliases are not yet provisioned in Stalwart (see deviation 4).
- No project/member management UI yet (API only); the members API is covered by unit-level rules, not
  by a dedicated integration test.
- Mailbox `isActive` is emulated via password rotation, not a native flag.
- Domain verification treats PTR as advisory and never fails the domain because of it.
- The dashboard has no pagination; lists are ordered and capped only by dataset size.
- No rate limiting on auth endpoints yet (phase 5 hardening).

## 6. Environment notes

- **Docker is installed but its Linux engine cannot start**: WSL2 has no distributions and the WSL
  optional component is disabled. Enabling it needs an elevated shell and a reboot:
  ```powershell
  dism.exe /online /enable-feature /featurename:Microsoft-Windows-Subsystem-Linux /all /norestart
  dism.exe /online /enable-feature /featurename:VirtualMachinePlatform /all /norestart
  # reboot, then:
  wsl --update
  ```
  Until then `docker compose -f infra/docker-compose.yml up -d` cannot be exercised on this machine.
- To keep phase 2 verifiable anyway, the **official Stalwart v1.1.0 Windows binary**
  (`stalwart-x86_64-pc-windows-msvc.zip`) runs locally against PostgreSQL on port 55432, with
  bootstrap completed via `x:Bootstrap/set` (which returns the generated admin credentials).
  This is a test-harness substitution only: the shipped deployment path remains Docker + the pinned
  image `stalwartlabs/stalwart:v1.1.0`.
- E2E runs the web app on **port 3100** because port 3000 is occupied by an unrelated local app; the
  Playwright config and `CORS_ORIGINS` reflect that.
- Integration tests use `TEST_DATABASE_URL` (`mailstack_test`) when present; otherwise the configured
  `DATABASE_URL` is used and every created row is deleted by the API at the end.

## 7. Gate for phase 3

1. Enable WSL2 and run the compose stack; confirm `docker compose ps` shows postgres/redis/stalwart
   healthy and the Stalwart wizard completes (the wizard writes `infra/stalwart/etc/config.json`).
2. Add the submission `NetworkListener` on 587 and point the API at the Dockerised Stalwart.
3. Then phase 3: API keys with scopes + rate limiting, templates + preview, the BullMQ send pipeline
   through Nodemailer → Stalwart :587, the inbound status webhook, OTP and notifications, the SDK
   methods, and the templates/logs/API-keys pages.
