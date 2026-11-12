# Samail documentation

**What this covers:** the index of operator and integrator documentation for Samail — a self-hosted,
multi-tenant mail platform (transactional API, webmail, and real IMAP/SMTP accounts).
**Applies to:** Samail 0.1.0 · **Last updated:** 2026-11-11

## Read in this order

If you are putting a server on the internet for the first time:

1. [install.md](./install.md) — prerequisites, secrets, first boot, the superadmin, upgrades, logs.
2. [dns-and-deliverability.md](./dns-and-deliverability.md) — MX, SPF, both DKIM records, DMARC, PTR,
   `dig` checks, spam triage.
3. [mail-clients.md](./mail-clients.md) — Thunderbird, Outlook, mobile; ports and TLS.
4. [backup-restore.md](./backup-restore.md) — the two databases, the bind mounts, the env file, and the
   restore order.

Then, depending on what you are building:

- [api-reference.md](./api-reference.md) — OpenAPI document, authentication, error envelope, rate
  limits, pagination, endpoint groups.
- [sdk.md](./sdk.md) — the `@samail/sdk` client: `sendMail`, `sendOtp`, `verifyOtp`,
  `sendNotifications`, typed errors.
- [tls-and-proxy.md](./tls-and-proxy.md) — how Caddy and Stalwart split 80/443 from the mail ports, and
  which service should own the certificate.

## All pages

| Page                                                     | Answers                                                              |
| -------------------------------------------------------- | -------------------------------------------------------------------- |
| [install.md](./install.md)                               | How do I get the production stack running, and how do I upgrade it?  |
| [dns-and-deliverability.md](./dns-and-deliverability.md) | Which DNS records do I publish, and why is my mail in spam?          |
| [api-reference.md](./api-reference.md)                   | How do I authenticate, call and page through the API?                |
| [sdk.md](./sdk.md)                                       | How do I send mail and OTPs from TypeScript?                         |
| [mail-clients.md](./mail-clients.md)                     | How do I connect Thunderbird, Outlook or a phone to a mailbox?       |
| [backup-restore.md](./backup-restore.md)                 | What do I back up, in which order do I restore it, and what breaks if I lose it? |
| [tls-and-proxy.md](./tls-and-proxy.md)                   | Who terminates TLS for HTTPS versus SMTP/IMAP?                       |

## Phase reports

Build history and the deviations behind the current behaviour. Read these when you need to know *why*
something is the way it is — they also list the known gaps at the time each phase closed.

| Report                                                   | Scope                                                          |
| -------------------------------------------------------- | -------------------------------------------------------------- |
| [phase-reports/phase-1.md](./phase-reports/phase-1.md)   | Monorepo, infrastructure, API skeleton, dashboard shell        |
| [phase-reports/phase-2.md](./phase-reports/phase-2.md)   | Auth, users and roles, projects, domains (DKIM/DNS), mailboxes |
| [phase-reports/phase-3.md](./phase-reports/phase-3.md)   | Sending: templates, queue, OTP, notifications, API keys, SDK   |
| [phase-reports/phase-4.md](./phase-reports/phase-4.md)   | Webmail: JMAP proxy, WebSocket push, threads, search           |
| [phase-reports/phase-5.md](./phase-reports/phase-5.md)   | Outbound webhooks, stats, audit log, hardening                 |

## Conventions used here

- **Commands assume the repository root** (`/opt/samail` in the install guide) and the production
  compose file, `infra/docker-compose.prod.yml`, with `--env-file infra/.env.prod`. The development
  stack is `infra/docker-compose.yml` with the repository-root `.env`.
- **Every port, env var, path and default in these pages was read from the code**, not from memory.
  Where the code and a page disagree, the code is right — please fix the page.
- **Placeholders** look like `<domain-id>`, `<STAMP>` or `msk_…`; everything else is literal.
- **Version and date** are at the top of each page. Behaviour that depends on Stalwart's version is
  stated per page; the stack pins `stalwartlabs/stalwart:v1.1.0`.
- Pages state their gaps explicitly rather than guessing. The two that matter for a production rollout
  today are called out in [install.md](./install.md) §4 and §8.
