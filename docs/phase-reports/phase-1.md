# Phase 1 — Skeleton & infrastructure

**Date:** 2026-11-10
**Scope:** monorepo, shared config, API skeleton (`/health`, Swagger, pino, Zod env, Prisma), dashboard
shell, package scaffolds, Docker Compose (PostgreSQL + Redis + Stalwart v1.1.0), first migration.
**Verdict:** phase 1 is green on everything that can run on this machine. Two items are
environment-bound and must be re-run on a Docker host before phase 2 starts — see
[Not verified here](#not-verified-here).

---

## 1. What was built

### Monorepo

- `pnpm` workspaces + Turborepo 2 with the `tasks` key; `typecheck`, `lint`, `test`, `build`,
  `test:integration`, `dev` pipelines, caching and dependency ordering.
- TypeScript 5.9 strict everywhere (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`).
- `@mailstack/config` ships the tsconfig presets (`base`, `library`, `nest`, `next`) plus ESLint 9
  flat-config presets (`base`, `nest`, `nextApp`) and the shared Prettier config.

### `apps/api` (NestJS 10 + Fastify 4)

- `GET /health` (unprefixed, for probes) returning the shared contract:
  `{ status, db, dbLatencyMs, version, uptimeSeconds, timestamp }`. The handler never throws: a dead
  database degrades to `status: "degraded"` / `db: "error"`.
- Global prefix `/api/v1` with `/health` excluded; the unprefixed alias returns 404 (asserted).
- Zod env validation at boot (`src/config/env.ts`): every variable in the brief, readable
  `EnvValidationError` listing each invalid key, `.env` discovery from the repo root.
- Prisma 6 + `User` model (cuid id, unique email, argon2-ready `passwordHash`, `UserRole`
  enum, `isActive`, `lastLoginAt`, timestamps) and the first migration.
- pino logging through `nestjs-pino`, with secret redaction (`authorization`, `cookie`,
  `x-api-key`, `set-cookie`), request-id propagation and a skip rule for `/health`.
- Global exception filter returning the `ApiError` contract (`statusCode`, `code`, `message`,
  optional `details`/`requestId`, `timestamp`) and echoing `x-request-id`.
- Swagger at `/api/docs` with the `x-api-key` security scheme and the OpenAPI document at
  `/api/docs/openapi.json`.

### `apps/web` (Next.js 15 + React 19)

- Dashboard shell: brand sidebar with platform/operations sections, disabled items marked "Soon"
  (they name the phase), mobile nav, sticky header with breadcrumb, environment badge and API docs
  link.
- Overview page (server component, `force-dynamic`): four stat cards (API, database, uptime,
  version), a live "System status" panel, a "Next steps" checklist that separates what works today
  from what lands in phase 2/3, the API endpoint card with copy buttons, and an "In this build"
  package list.
- `GET /api/health` route handler acts as a same-origin BFF proxy, so Zod validation stays on the
  server and the browser never needs CORS or the internal URL.
- shadcn/ui New York + Zinc foundation (`components.json`, CSS variables, button/card/badge/
  separator/skeleton, `cn()`), TanStack Query provider, Geist font (bundled, no network at build).
- The literal string `API: ok` is rendered server-side (verified in the HTML payload), not only
  after hydration.

### Packages

- `@mailstack/contracts` — Zod schemas + inferred types for `HealthResponse` and `ApiError`, with
  tests covering status enums, ISO timestamps and negative latency.
- `@mailstack/sdk` — `MailstackClient` (base URL normalisation, `x-api-key` header, timeout via
  `AbortSignal`, injectable fetch) and `MailstackApiError` mapping HTTP/network/schema failures onto
  stable codes (`RATE_LIMITED`, `NETWORK_ERROR`, `INVALID_RESPONSE`, …).
- `@mailstack/templates` — react-email base layout, OTP and notification templates plus
  `renderTemplate()` / `renderTemplateText()`.

### Infra

- `infra/docker-compose.yml`: PostgreSQL 16 (init SQL creating the separate `stalwart` role and
  database), Redis 7 with AOF, Stalwart pinned to `stalwartlabs/stalwart:v1.1.0` with `init: true`,
  the pinned bootstrap admin, persisted `/etc/stalwart` + `/var/lib/stalwart`, mail ports and a
  healthcheck using `/healthz/live`.
- `infra/stalwart/config.example.json`: the v1.1.0 declarative data-store bootstrap (PostgreSQL,
  password injected from `STALWART_DB_PASSWORD`).
- `infra/postgres/init/01-stalwart-db.sql`: idempotent role/database creation; Prisma never touches
  that database.

---

## 2. Test results

Run from the repository root on this machine (Windows 11, Node 24.20.0, pnpm 12.18.0):

| Step        | Command                          | Result                                                                                                                                     |
| ----------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Types       | `pnpm typecheck`                 | **6/6 tasks pass**, zero errors                                                                                                            |
| Lint        | `pnpm lint`                      | **5/5 tasks pass**, zero warnings                                                                                                          |
| Unit        | `pnpm test`                      | **5/5 tasks, 22 tests pass** (contracts 5, sdk 5, templates 3, api 9)                                                                      |
| Build       | `pnpm build`                     | **5/5 tasks pass**; Next compiled in 4.2 s, `/overview` and `/api/health` dynamic                                                          |
| Migration   | `prisma migrate dev --name init` | applied `20261110095307_init`; `users` table + enum + unique index                                                                         |
| Integration | `pnpm test:integration`          | **4/4 pass** against real PostgreSQL 18                                                                                                    |
| Live API    | `node dist/main.js`              | `GET /health` → `{"status":"ok","db":"ok","dbLatencyMs":7.68,...}`; `/api/docs` → 200; `/api/v1/health` → 404                              |
| Live web    | `next start`                     | `/overview` → 200, HTML contains `API: ok`, `System status`, `Next steps`; `/` → 307 to `/overview`; `/api/health` proxy returns `ok:true` |

Integration coverage in this phase: health against the real database, prefix exclusion, Swagger UI +
OpenAPI document, and the `ApiError` shape (with `x-request-id`) for unknown routes.

### Not verified here

This machine has **no Docker**, so the following phase-1 acceptance items could not be executed:

1. `docker compose ps` showing postgres/redis/stalwart healthy. The file parses (YAML validated, 3
   services, expected port map) but it has never been started.
2. Stalwart booting clean and `http://localhost:8080/admin` accepting the login.
3. Redis connectivity (phase 1 does not use Redis yet; `REDIS_URL` is validated only).

Run on a Docker host before phase 2:

```bash
cp .env.example .env
docker compose -f infra/docker-compose.yml up -d
docker compose -f infra/docker-compose.yml ps        # expect 3 × healthy
# then open http://localhost:8080/admin and sign in as admin with STALWART_ADMIN_PASSWORD
```

---

## 3. Deviations from the brief (explicit)

| #   | Brief                                    | Implemented                                                                                                                        | Why                                                                                                                                                                                                                                                                                    |
| --- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `infra/stalwart/config.toml`             | `infra/stalwart/config.example.json`                                                                                               | Stalwart **v1.1.0** (current release) reads `config.json`; TOML is pre-1.0. The v1 file holds _only_ the data store, and the running configuration lives in the database. The container's `CMD` is `--config /etc/stalwart/config.json`.                                               |
| 2   | Stalwart bootstrapped from a config file | Default = **bootstrap wizard**; declarative file optional                                                                          | v1 enters bootstrap mode when `config.json` is absent, serving the admin UI on 8080. That is the documented, recommended path and it satisfies the phase-1 check "admin UI at localhost:8080 must log in". The declarative path is documented in the README and shipped as an example. |
| 3   | Admin UI at `:8080` in steady state      | `:8080/admin` **only during bootstrap**; afterwards `https://<hostname>/admin` on 443                                              | Documented v1 behaviour. Compose therefore does not publish 443 in dev; phase 6 fronts Stalwart with Caddy/Traefik.                                                                                                                                                                    |
| 4   | Ports 25/587/465/143/993/4190/8080       | All published, but **587 and 143 are not default listeners** in v1                                                                 | They need explicit `NetworkListener` objects; publishing them alone serves nothing. Creating them is phase 2 work through the JMAP management API.                                                                                                                                     |
| 5   | Stalwart Admin **REST** API              | Stalwart's management surface is **JMAP** (`/jmap`, `x:Domain/set`, …), with Bearer/Basic auth; `/api` is a small non-CRUD surface | Documented v1 architecture. The typed client in phase 2 will speak JMAP; the intent (manage domains/accounts/DKIM programmatically) is unchanged.                                                                                                                                      |
| 6   | Prisma ORM (no version)                  | **Prisma 6.19.3**                                                                                                                  | Prisma 7/8 is ESM-only, requires driver adapters and `prisma.config.ts`, and the generated client leaves `node_modules`. NestJS 10 is CommonJS. Pinning the last v6 line keeps the mandated Nest 10 stack coherent; revisit when Nest is upgraded.                                     |
| 7   | `Swagger at /api/docs`                   | `/api/docs` UI + `/api/docs/openapi.json`                                                                                          | Nest's default document path would be `/api/docs-json`; an explicit `jsonDocumentUrl` is clearer.                                                                                                                                                                                      |
| 8   | Node 20 LTS                              | `engines: >=20.19.0`; verified on Node 24 here                                                                                     | 20 LTS remains the deployment target; the constraint is the floor, and this host only has Node 24.                                                                                                                                                                                     |

### Bugs found and fixed during verification

- `@mailstack/config`'s `exports` pattern mapped `library.json` → `library.json.json`, silently
  breaking every `extends` (hundreds of misleading `esModuleInterop`/`target` errors). Fixed.
- `nestjs-pino` registers its middleware on `'*'`, which Fastify 4's path-to-regexp 6 rejects
  (`Unexpected MODIFIER`). Fixed by `forRoutes: [{ path: '(.*)', method: RequestMethod.ALL }]` —
  this was the real cause of the Swagger failure, not `SwaggerModule.setup`.
- A react-email template test asserted on text that react-email splits with `<!-- -->` comments. The
  assertion was wrong, not the template; the test now normalises comments and also covers the
  singular "1 minute" case.
- 404 responses from Fastify's default handler did not carry `x-request-id`; the exception filter now
  sets the header itself.
- `dotenv-cli` v11 changed its CLI (`dotenv run -f … --`); the Prisma scripts were updated.
- Next's `output: 'standalone'` fails on Windows without symlink privileges; it is now enabled by
  `NEXT_OUTPUT=standalone`, which the phase-6 Docker build will set.

---

## 4. Dependencies added beyond the brief (and why)

| Package                                                                                     | Reason                                                                                                                 |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `@nestjs/cli`                                                                               | Canonical `nest build` / `nest start --watch`; the alternative was hand-rolled `tsc -w` + `node --watch` orchestration |
| `dotenv`, `dotenv-cli`                                                                      | One root `.env` shared by API, Prisma CLI and Compose                                                                  |
| `pino-pretty`                                                                               | Human-readable logs in development only                                                                                |
| `geist`                                                                                     | Bundled font files, so builds do not fetch Google Fonts                                                                |
| `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `tailwindcss-animate` | shadcn/ui (New York) requirement                                                                                       |
| `vitest`                                                                                    | Package unit tests (allowed by the brief)                                                                              |
| `jest`, `ts-jest`, `@types/jest`                                                            | API unit + integration tests per the brief                                                                             |

No Radix primitives yet: phase 1 only needs static components, so none were added pre-emptively.

---

## 5. Known limitations

- No authentication: every route is public (setup wizard, login, guards are phase 2).
- Only the `User` model exists; projects, domains, mailboxes, API keys, templates, messages, OTP
  codes, webhooks and audit log arrive in their phases.
- The Stalwart client module does not exist yet; `STALWART_*` values are validated but unused.
- Redis is not connected to anything yet (BullMQ starts in phase 3).
- `/health` checks the database only.
- No Playwright suite yet (phase 2 starts the e2e suite); the phase-1 UI was verified through the
  rendered HTML and a browser snapshot.
- No CI pipeline yet (phase 6).

## 6. Environment notes (not repository changes)

- Docker is not installed on this host, hence the unverified items above.
- Integration tests ran against a throwaway PostgreSQL 18 cluster on port **55432**
  (`initdb` + `postgres.exe -D %TEMP%\mailstack-pgdata -p 55432`, trust auth). It is still running;
  stop it with `pg_ctl -D %TEMP%\mailstack-pgdata stop` or by ending that `postgres.exe`.
  `pg_ctl start` itself fails on this host with shared-memory error 487, so the server was started
  directly — an environment quirk, unrelated to the repo.
- Prisma's schema engine could not be spawned from the pnpm store path on this host (`ENOENT`
  although the binary existed). Migrations were run with
  `PRISMA_SCHEMA_ENGINE_BINARY=C:\pg-engines\schema-engine-windows.exe`. Linux/Docker does not need
  this.

## 7. Gate for phase 2

1. Run the three Docker checks above on a machine with Docker and paste `docker compose ps`.
2. Confirm the Stalwart wizard completes against PostgreSQL and `config.json` lands in
   `infra/stalwart/etc/`.
3. Then phase 2 starts: setup wizard, login/refresh/logout, users & roles, projects & members,
   Stalwart JMAP client, domains (DKIM + DNS verification), mailboxes, and the first Playwright flows.
