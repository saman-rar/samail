# samail

Self-hosted, multi-tenant mail platform: a transactional email API with a TypeScript SDK, a full
webmail, and real IMAP/SMTP accounts for Thunderbird, Outlook and mobile clients â€” all on your own
server, with no external SaaS.

> **Status: phase 6 of 6 complete.** Dashboard auth, projects, domains, mailboxes, transactional
> sending with templates, OTP, notifications, API keys, delivery logs and the SDK all work against the
> Docker stack (Stalwart v1.1.0 + PostgreSQL + Redis), and webmail â€” JMAP proxy, socket push and a
> three-pane client â€” works end to end under `/mail`; outbound webhooks, stats and the audit log are
> live in the dashboard. See [docs/phase-reports/phase-5.md](docs/phase-reports/phase-5.md) for
> results and known gaps.

## Stack

| Layer       | Choice                                                                                  |
| ----------- | --------------------------------------------------------------------------------------- |
| Monorepo    | pnpm workspaces + Turborepo 2 (`tasks` key), TypeScript strict                          |
| API         | NestJS 10 on Fastify 4, Prisma 6 + PostgreSQL 16, Zod (nestjs-zod), pino, Swagger       |
| Web         | Next.js 15 App Router, React 19, Tailwind + shadcn/ui (New York / Zinc), TanStack Query |
| Mail engine | Stalwart Mail Server v1.1.0 (SMTP/IMAP/JMAP/ManageSieve) backed by PostgreSQL           |
| Queue       | Redis 7 + BullMQ                                                                        |
| Packages    | `@samail/contracts` (Zod), `@samail/sdk`, `@samail/templates` (react-email)             |
| Tests       | Jest + Vitest, Fastify inject, imapflow for real IMAP checks, Playwright                |

## What works today

- **Transactional email** â€” `POST /api/v1/mail/send` with an API key, rendered from a template or
  inline HTML, queued in BullMQ, submitted to Stalwart on 587 (STARTTLS) and tracked to `DELIVERED`
  through Stalwart webhooks.
- **OTP** â€” numeric codes (4â€“8 digits, TTL, max 5 attempts, single use, per-recipient throttling),
  hashed at rest; `POST /api/v1/otp/send` and `/otp/verify`.
- **Notifications** â€” one templated message per recipient, up to 100 per request.
- **Templates** â€” per-project HTML with `{{variables}}`, built-ins seeded, live preview.
- **API keys** â€” scoped (`mail:send`, `otp:send`, `otp:verify`, `notifications:send`, `inbox:read`,
  `inbox:write`, `webhooks:manage`), hashed, shown once, 120 req/min per key.
- **Dashboard** â€” setup/login, projects, domains with DNS verification, mailboxes, templates, logs
  with status/recipient/date filters and delivery timelines, API keys.
- **SDK** â€” `sendMail`, `sendOtp`, `verifyOtp`, `sendNotifications` with typed errors.

## Prerequisites

- Node.js **20.19+** (developed against Node 20 LTS)
- pnpm **10+** (`corepack enable`)
- Docker Engine with Compose v2
- A domain you control (only needed for real mail delivery; `*.localtest.me` works locally)

## Quick start

```bash
cp .env.example .env          # then edit the secrets
pnpm install
pnpm infra:up                 # PostgreSQL 16, Redis 7, Stalwart v1.1.0
pnpm db:deploy                # apply Prisma migrations
pnpm dev                      # API :4000 + dashboard :3000
```

Open <http://localhost:3000> â€” the first visit redirects to **/setup**, where you create the
superadmin account.

### Stalwart first boot

Stalwart starts in **bootstrap mode** (HTTP 8080) whenever `/etc/stalwart/config.json` is absent:

1. Open <http://localhost:8080/admin> and sign in as `admin` with `STALWART_ADMIN_PASSWORD`.
2. Choose PostgreSQL (`postgres:5432`, database `stalwart`, user `stalwart`).
3. The wizard writes `config.json` and creates `admin@<default domain>`; put those credentials into
   `STALWART_ADMIN_USER` / `STALWART_ADMIN_PASSWORD`.
4. Create the **587 submission listener** and the **delivery webhook** (both over JMAP; they need a
   container restart to take effect). `docs/phase-reports/phase-3.md` documents the exact requests;
   phase 6 automates them in `setup.sh`.

> Stalwart v1.x is a breaking major: configuration is **JSON** (not TOML) and holds only the data
> store; everything else lives in the database and is managed over JMAP (`POST /jmap`). Ports 587
> (submission) and 143 (IMAP) are **not** default listeners.

## Sending email

```ts
import { SamailClient } from '@samail/sdk';

const samail = new SamailClient({
  baseUrl: 'https://mail.example.com',
  apiKey: process.env.SAMAIL_API_KEY!,
});

await samail.sendMail({
  to: 'user@example.com',
  template: 'otp',
  variables: { code: '428913', expiresInMinutes: 5 },
});

const { messageId } = await samail.sendOtp({ to: 'user@example.com' });
const { verified } = await samail.verifyOtp({ to: 'user@example.com', code: '428913' });
```

```bash
curl -X POST http://localhost:4000/api/v1/mail/send \
  -H "x-api-key: msk_..." -H "content-type: application/json" \
  -d '{"to":"user@example.com","subject":"Hello","html":"<p>Hi</p>"}'
```

## Repository layout

```
apps/
  api/        NestJS control plane (auth, projects, domains, mailboxes, api keys,
              templates, mail pipeline, otp, notifications, webhooks)
  web/        Next.js dashboard (+ Playwright e2e in apps/web/e2e)
packages/
  config/     shared tsconfig / ESLint / Prettier presets
  contracts/  Zod schemas + types shared by api, web and sdk
  sdk/        typed API client for external applications
  templates/  react-email components for programmatic/system mail
infra/        docker-compose.yml, Postgres init SQL, Stalwart config
docs/         installation, deliverability and API docs (phase 6), phase reports
```

## Scripts

| Command                                                    | What it does                                       |
| ---------------------------------------------------------- | -------------------------------------------------- |
| `pnpm dev`                                                 | Runs every workspace in watch mode (API + web)     |
| `pnpm build`                                               | Builds all packages (Turborepo, cached)            |
| `pnpm typecheck`                                           | `tsc --noEmit` in every workspace                  |
| `pnpm lint`                                                | ESLint 9 flat config in every workspace            |
| `pnpm test`                                                | Unit tests (Vitest for packages, Jest for the API) |
| `pnpm test:integration`                                    | API + Stalwart + Redis integration suite           |
| `pnpm --filter @samail/web test:e2e`                       | Playwright browser suite (starts both servers)     |
| `pnpm db:migrate` / `db:deploy` / `db:generate`            | Prisma workflows                                   |
| `pnpm infra:up` / `infra:down` / `infra:ps` / `infra:logs` | Docker Compose lifecycle                           |

## Configuration

Validated once at boot by a Zod schema (`apps/api/src/config/env.ts`).

| Variable                                          | Required | Default                 | Notes                                            |
| ------------------------------------------------- | -------- | ----------------------- | ------------------------------------------------ |
| `NODE_ENV`                                        | no       | `development`           | `development` \| `test` \| `production`          |
| `PORT`                                            | no       | `4000`                  | API port                                         |
| `LOG_LEVEL`                                       | no       | `info`                  | pino level                                       |
| `DATABASE_URL`                                    | **yes**  | â€”                       | PostgreSQL connection string (app database)      |
| `REDIS_URL`                                       | **yes**  | â€”                       | BullMQ + rate limiting                           |
| `APP_BASE_URL` / `WEB_BASE_URL`                   | no       | localhost               | Public URLs                                      |
| `CORS_ORIGINS`                                    | no       | `http://localhost:3000` | Comma-separated allow-list                       |
| `JWT_SECRET`                                      | **yes**  | â€”                       | Min 32 chars                                     |
| `ENCRYPTION_KEY`                                  | **yes**  | â€”                       | 64 hex chars (AES-256-GCM for mailbox passwords) |
| `STALWART_BASE_URL`                               | no       | `http://localhost:8080` | Admin/JMAP base URL                              |
| `STALWART_ADMIN_USER` / `STALWART_ADMIN_PASSWORD` | **yes**  | â€”                       | Permanent administrator                          |
| `STALWART_WEBHOOK_SECRET`                         | **yes**  | â€”                       | Min 16 chars; sent as `x-webhook-secret`         |
| `MAIL_HOSTNAME`                                   | no       | `mail.localtest.me`     | MX/PTR guidance and DNS checks                   |
| `SMTP_HOST` / `SMTP_PORT`                         | no       | `127.0.0.1` / `587`     | Submission endpoint                              |
| `SMTP_SECURE`                                     | no       | `false`                 | `true` for implicit TLS (465)                    |
| `SMTP_ALLOW_INVALID_CERTS`                        | no       | `true`                  | Local self-signed certificates                   |
| `NEXT_PUBLIC_API_URL` / `API_INTERNAL_URL`        | no       | `http://localhost:4000` | Browser / server-side API URLs                   |
| `TEST_DATABASE_URL`                               | no       | â€”                       | Dedicated database for integration tests         |

Generate secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Testing

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build   # no external services needed
pnpm infra:up && pnpm db:deploy && pnpm test:integration # Docker stack required
pnpm --filter @samail/web test:e2e                    # browser flows
```

The integration suite boots the Nest app in-process and talks to the real Stalwart (SMTP 587, IMAP 993) and Redis; it creates uniquely named projects and removes them afterwards.

## Roadmap

| Phase | Scope                                                        | Status      |
| ----- | ------------------------------------------------------------ | ----------- |
| 1     | Monorepo, infra, API skeleton, dashboard shell               | âœ… complete |
| 2     | Auth, users & roles, projects, domains (DKIM/DNS), mailboxes | âœ… complete |
| 3     | Sending: templates, queue, OTP, notifications, API keys, SDK | âœ… complete |
| 4     | Webmail: JMAP proxy, WebSocket push, threads, search         | âœ… complete |
| 5     | Outbound webhooks, stats, audit log, hardening               | âœ… complete |
| 6     | Production compose, setup script, docs, CI                   | done        |

## License

MIT
