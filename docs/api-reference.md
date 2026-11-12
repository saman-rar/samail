# API reference

**What this covers:** how to get the OpenAPI document, how the three authentication schemes work, the
error envelope, rate limits, pagination and the main endpoint groups.
**Applies to:** Samail API 0.1.0 · **Last updated:** 2026-11-11

## 1. The OpenAPI document

The API generates the document at boot from its controllers (`apps/api/src/app.factory.ts`):

| What                | Where                                          |
| ------------------- | ---------------------------------------------- |
| Swagger UI          | `https://mail.example.com/api/docs`            |
| Machine-readable    | `https://mail.example.com/api/docs/openapi.json` |

Both are public — they describe the API, they do not expose data. The JSON is what you feed to
`openapi-generator` or Postman; it is regenerated on every start, so it always matches the running
build. `SAMAIL_VERSION` (`apps/api/src/common/version.ts`) is the document version.

## 2. Base URL and prefix

Every route lives under `/api/v1`, except `GET /health`, which is deliberately unprefixed so
orchestrators can probe the container (`app.factory.ts` excludes it from the global prefix).

| Environment | Base URL                                        |
| ----------- | ----------------------------------------------- |
| Production  | `https://<APP_DOMAIN>` — Caddy proxies `/api/*` |
| Local dev   | `http://localhost:4000`                          |

## 3. Authentication

| Scheme               | Header / mechanism                       | Used by                                              |
| -------------------- | ---------------------------------------- | ---------------------------------------------------- |
| Dashboard JWT        | `Authorization: Bearer <accessToken>`    | every control-plane route                            |
| Project API key      | `x-api-key: msk_…`                       | `POST /mail/send`, `/otp/*`, `/notifications/send`   |
| Webhook signature    | `X-Samail-Signature`                     | outbound webhooks Samail sends to **your** endpoint  |

**Dashboard JWT.** `POST /api/v1/auth/login` returns `{ accessToken, expiresIn, user }`; `expiresIn`
is 900 seconds. A refresh token is set as an httpOnly cookie named `samail_refresh`, scoped to
`/api/v1/auth`, valid 7 days; `POST /api/v1/auth/refresh` rotates it into a new access token. Roles
are `SUPERADMIN`, `ADMIN`, `MEMBER`, and project routes additionally check the caller's project role.

**API keys.** Created in the dashboard or with `POST /api/v1/api-keys`; the secret is returned exactly
once and starts with `msk_`. Keys are stored hashed and carry scopes: `mail:send`, `otp:send`,
`otp:verify`, `notifications:send`, `inbox:read`, `inbox:write`, `webhooks:manage`. A key without the
required scope gets `403 FORBIDDEN` with the missing scope named in the message.

**Webhook signatures.** Each delivery carries
`X-Samail-Signature: t=<unix seconds>,v1=<hex hmac>` where the HMAC is SHA-256 over
`"<t>.<raw request body>"` with the endpoint's signing secret. Reject timestamps older than 300
seconds and compare in constant time (`apps/api/src/outbound-webhooks/webhook-signature.ts`):

```js
const [t, v1] = header.replace(/^t=/, '').split(',v1=');
const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
if (Math.abs(Date.now() / 1000 - Number(t)) > 300) throw new Error('stale');
if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1))) throw new Error('bad signature');
```

Deliveries time out after 10 s, make up to 5 attempts with exponential backoff from 10 s, and carry
`user-agent: Samail-Webhooks/1.0`. Events: `message.queued`, `message.sent`, `message.delivered`,
`message.bounced`, `message.failed`, `webhook.test`, or `*`.

## 4. Error envelope

Every failure — validation, auth, Stalwart, unexpected exceptions — is normalised to one shape
(`packages/contracts/src/errors.ts`, applied by `AllExceptionsFilter`):

```json
{
  "statusCode": 422,
  "code": "UNPROCESSABLE_ENTITY",
  "message": "Request validation failed",
  "details": [{ "path": "to", "message": "Invalid email address" }],
  "requestId": "0f8c…",
  "timestamp": "2026-11-11T09:12:31.004Z"
}
```

Branch on `code`, never on `message`. Codes: `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`,
`CONFLICT`, `UNPROCESSABLE_ENTITY`, `RATE_LIMITED`, `INTERNAL_ERROR`, `UNAVAILABLE`.
`details` is present for validation failures (422) and lists one entry per offending field.
`requestId` matches the `x-request-id` response header and the server log line. In production,
unexpected 500s return a generic message; the detail stays in the logs.

## 5. Rate limits

| Scope                                | Limit                     | Window |
| ------------------------------------ | ------------------------- | ------ |
| Per API key                          | 120 requests              | 60 s   |
| `POST /auth/login` (per IP)           | 10 requests               | 60 s   |
| `POST /auth/refresh` (per IP)         | 60 requests               | 60 s   |
| `POST /auth/setup` (per IP)           | 5 requests                | 300 s  |
| `POST /mail/session` (per IP)         | 10 requests               | 60 s   |
| OTP per project + recipient           | 1 burst, then 5 total     | 30 s / 1 h |

Exceeding a limit returns `429` with `code: "RATE_LIMITED"`. The OTP throttles are the useful ones to
handle in a UI: the 30-second burst limit answers
`Wait <n>s before requesting another code`. The credential endpoints (`/auth/*`, `/mail/session`) are
throttled per IP and that guard is inert when `NODE_ENV=test`; the per-key limit is always enforced.

## 6. Pagination

There is **no cursor and no `next` link**. List endpoints return a bare JSON array, newest first, and
you narrow with query parameters:

| Endpoint                | Parameters                                                            | Default / max     |
| ----------------------- | --------------------------------------------------------------------- | ----------------- |
| `GET /messages`         | `projectId` (required), `status`, `recipient`, `from`, `to`, `limit`   | 50 / 200          |
| `GET /audit`            | `limit`, `action`, `projectId`                                        | 50 / 200          |
| `GET /mail/emails`      | `mailboxId`, `folderId`, `text`, `page`, `limit`, `collapseThreads`    | page 1 / 25, max 100 |
| `GET /stats/overview`   | `projectId`, `hours`                                                  | 24 h / 336 h      |

`from` and `to` on `/messages` are the inclusive `createdAt` range in ISO 8601, not addresses;
`recipient` filters a single address inside the `to` list.

## 7. Endpoint groups

All paths below are relative to `/api/v1`.

| Group         | Paths                                                                                              | Auth        |
| ------------- | -------------------------------------------------------------------------------------------------- | ----------- |
| Setup / auth  | `GET /setup/status`, `POST /setup`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me` | public / JWT |
| Users         | `GET /users`, `POST /users`, `GET /users/me`, `PATCH /users/me`, `PATCH /users/me/password`, `PATCH /users/:id` | JWT, role-checked |
| Projects      | `GET, POST /projects`, `GET, PATCH, DELETE /projects/:id`, `GET, POST /projects/:id/members`, `PATCH, DELETE /projects/:id/members/:memberId` | JWT |
| Domains       | `GET /domains?projectId=`, `POST /domains`, `GET /domains/:id`, `POST /domains/:id/verify`, `DELETE /domains/:id` | JWT |
| Mailboxes     | `GET /mailboxes?projectId=`, `POST /mailboxes`, `GET /mailboxes/:id`, `PATCH /mailboxes/:id`, `POST /mailboxes/:id/password`, `DELETE /mailboxes/:id` | JWT |
| Templates     | `GET, POST /templates`, `GET, PATCH, DELETE /templates/:id`, `POST /templates/:id/preview`         | JWT |
| Sending       | `POST /mail/send`                                                                                  | API key `mail:send` |
| OTP           | `POST /otp/send`, `POST /otp/verify`                                                               | API key `otp:send` / `otp:verify` |
| Notifications | `POST /notifications/send`                                                                          | API key `notifications:send` |
| Message log   | `GET /messages?projectId=`, `GET /messages/:id`                                                    | JWT |
| API keys      | `GET /api-keys?projectId=`, `POST /api-keys`, `DELETE /api-keys/:id`                               | JWT |
| Webhooks      | `GET, POST /webhooks/endpoints`, `PATCH, DELETE /webhooks/endpoints/:id`, `POST /webhooks/endpoints/:id/rotate-secret`, `POST /webhooks/endpoints/:id/test`, `GET /webhooks/endpoints/:id/deliveries` | JWT |
| Stats / audit | `GET /stats/overview`, `GET /audit`                                                                | JWT / SUPERADMIN |
| Webmail       | `POST /mail/session`, `GET /mail/folders`, `GET /mail/emails`, `GET, PATCH, DELETE /mail/emails/:id`, `POST /mail/submit`, `POST /mail/attachments`, `GET /mail/blobs/:blobId` | mail token or JWT |
| Health        | `GET /health` (no prefix)                                                                          | public      |

`POST /webhooks/stalwart` is the receiver Stalwart calls; it is not part of the public surface and
authenticates with the shared `x-webhook-secret` header.

## 8. Two requests end to end

```bash
# 1. dashboard token
TOKEN=$(curl -s https://mail.example.com/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"admin@example.com","password":"…"}' | jq -r .accessToken)

# 2. transactional send with a project API key
curl -s https://mail.example.com/api/v1/mail/send \
  -H "x-api-key: msk_…" -H 'content-type: application/json' \
  -d '{"to":"user@example.com","template":"otp","variables":{"code":"428913","expiresInMinutes":5}}'
```

The send returns `{ id, status: "QUEUED", messageId }` — delivery is asynchronous. Follow it with
`GET /api/v1/messages/:id` (status plus event timeline) or subscribe a webhook to `message.delivered`.

For a typed client instead of raw HTTP, see [sdk.md](./sdk.md).
