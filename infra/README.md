# Infrastructure

Everything here runs on Docker Compose. Three services:

| Service    | Image                          | Host port                                        | Purpose                                                |
| ---------- | ------------------------------ | ------------------------------------------------ | ------------------------------------------------------ |
| `postgres` | `postgres:16-alpine`           | `5432` (override)                                | app database `samail` + Stalwart's `stalwart` database |
| `redis`    | `redis:7-alpine`               | `6379`                                           | BullMQ queues, rate limiting, JMAP session cache       |
| `stalwart` | `stalwartlabs/stalwart:v1.1.0` | `25`, `465`, `587`, `143`, `993`, `4190`, `8080` | MTA, IMAP, JMAP, ManageSieve                           |

## Ports and overrides

`POSTGRES_PORT` defaults to **5432**. If the host already runs PostgreSQL there, copy
`infra/.env.example` to `infra/.env` and set another port:

```bash
POSTGRES_PORT=5433
```

and update `DATABASE_URL` in the repository-root `.env` to the same port. Compose reads
`infra/.env` automatically; nothing else needs to change.

`STALWART_ADMIN_PASSWORD` and `STALWART_DB_PASSWORD` in `infra/.env` feed the container's bootstrap
admin and the Stalwart database role.

## Stalwart configuration

Two objects cannot be expressed in `stalwart/config.json` (v1 keeps only the data store there):

1. the **587 submission listener** (v1 does not enable 587 by default),
2. the **delivery WebHook** that reports delivery/bounce events back to the API.

`infra/scripts/stalwart-configure.mjs` (wrapped by `stalwart-configure.sh`) creates or updates both
idempotently and restarts the container **only when something changed**:

```bash
node infra/scripts/stalwart-configure.mjs          # apply
node infra/scripts/stalwart-configure.mjs --check  # exit 1 if the stack needs changes
```

Environment: `STALWART_BASE_URL`, `STALWART_ADMIN_USER`, `STALWART_ADMIN_PASSWORD`,
`STALWART_WEBHOOK_SECRET`, `STALWART_WEBHOOK_URL` (default
`http://host.docker.internal:4000/api/v1/webhooks/stalwart`), `STALWART_CONTAINER`
(default `samail-stalwart-1`), `STALWART_LISTENER_PORT` (default `587`). Values fall back to the
repository-root `.env`.

Subscribed events: `queue.authenticated-message-queued`, `delivery.delivered`, `delivery.failed`,
`delivery.dsn-temp-fail`, `delivery.dsn-perm-fail`, `delivery.rcpt-to-rejected`,
`delivery.message-rejected`.

## Persistence

Listener, WebHook, domains, accounts and DKIM keys live in Stalwart's PostgreSQL database, so
`docker compose down && docker compose up -d` (without `-v`) keeps them. Changing either object
requires a container restart, which the script performs automatically.
