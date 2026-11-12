# TypeScript SDK (`@samail/sdk`)

**What this covers:** installing the client, constructing it, calling `sendMail`, `sendOtp`,
`verifyOtp` and `sendNotifications`, and handling the typed errors, timeouts and retries.
**Applies to:** `@samail/sdk` 0.1.0 (API 0.1.0) · **Last updated:** 2026-11-11

The client is a thin, typed wrapper over the REST API: it builds the request, sends `x-api-key`, parses
the response with the Zod schema from `@samail/contracts`, and throws one error class for everything
that fails (`packages/sdk/src/client.ts`).

## 1. Install

The package is `"private": true` and points at `dist/index.js` — **it is not published to npm**, and
there is no registry artifact to install. Build it in the repository first:

```bash
pnpm install
pnpm --filter @samail/sdk build     # tsc -> packages/sdk/dist
```

Inside this monorepo, depend on it with the workspace protocol (replace `@acme/app` with the package
that will import it):

```bash
pnpm --filter @acme/app add @samail/sdk@workspace:*
```

From a project outside the monorepo there is no supported install path yet: the package's only runtime
dependency, `@samail/contracts`, is also private and resolved through the workspace. Linking the built
`packages/sdk` directory works only if that `node_modules` is present (run `pnpm install` at the
repository root). Treat publishing as an open task, not as a command you can guess.

## 2. Construct the client

```ts
import { SamailClient } from '@samail/sdk';

const samail = new SamailClient({
  baseUrl: 'https://mail.example.com',
  apiKey: process.env.SAMAIL_API_KEY, // msk_…, scope-dependent
  timeoutMs: 15_000,                 // optional, this is the default
});
```

| Option           | Type                        | Default               | Notes                                                  |
| ---------------- | --------------------------- | --------------------- | ------------------------------------------------------ |
| `baseUrl`        | `string`                    | — (required)          | trailing slashes are stripped; empty string throws `TypeError` |
| `apiKey`         | `string`                    | `undefined`           | required by every method except `health()`             |
| `fetch`          | `(input, init) => Promise<Response>` | global `fetch` | injection point for tests or non-Node runtimes         |
| `timeoutMs`      | `number`                    | `15000`               | per request, applied with `AbortSignal.timeout`        |
| `defaultHeaders` | `Record<string, string>`    | `{ accept: 'application/json' }` | merged over the default, e.g. a tracing header |

The same client can be reused for every call; it holds no session state.

## 3. Methods

| Method                                  | HTTP call                     | Scope required       | Returns                       |
| --------------------------------------- | ----------------------------- | -------------------- | ----------------------------- |
| `health(options?)`                      | `GET /health`                 | none                 | `HealthResponse`              |
| `sendMail(input, options?)`             | `POST /api/v1/mail/send`      | `mail:send`          | `{ id, status, messageId }`   |
| `sendOtp(input, options?)`              | `POST /api/v1/otp/send`       | `otp:send`           | `{ messageId, expiresAt }`    |
| `verifyOtp(input, options?)`            | `POST /api/v1/otp/verify`     | `otp:verify`         | `{ verified }`                |
| `sendNotifications(input, options?)`    | `POST /api/v1/notifications/send` | `notifications:send` | `{ queued, messageIds }`  |

`options` is optional on every call and accepts one field: `{ signal?: AbortSignal }`. The methods are
flat — `sendMail`, not `mail.send` — and each one maps to exactly one endpoint in the table above.

### Transactional email

```ts
const { id, status, messageId } = await samail.sendMail({
  to: 'user@example.com',
  template: 'otp',                                  // or subject + html/text
  variables: { code: '428913', expiresInMinutes: 5 },
});

await samail.sendMail({
  to: ['a@example.com', 'b@example.com'],           // 1–50 recipients
  subject: 'Your invoice',
  html: '<p>Attached in your dashboard.</p>',
  text: 'Attached in your dashboard.',
  from: 'billing@example.com',                      // must belong to a registered domain
});
```

Rules the API enforces and the SDK does not pre-check: `subject` is required unless a `template` is
given, and at least one of `template`, `html`, `text` must be present. `from` must be on a domain
registered in the project — otherwise the call rejects with `BAD_REQUEST`
(*"Sender domain is not registered in this project"*).

The response is `QUEUED`: the API writes the message, enqueues it, and the worker submits it to
Stalwart. The queue makes up to 3 attempts with 5-second exponential backoff before the message
becomes `FAILED`; delivery to the recipient is then Stalwart's job.

### One-time codes

```ts
const { messageId, expiresAt } = await samail.sendOtp({ to: 'user@example.com' });
// length 4–8 (default 6), ttlSeconds 60–900 (default 300); template defaults to "otp"

const { verified } = await samail.verifyOtp({ to: 'user@example.com', code: '428913' });
```

The code is never returned by the API — only emailed. Verification is single-use with at most 5
attempts. Per-recipient throttling is a 429: one request per 30 seconds, five per hour.

### Notifications

```ts
const { queued, messageIds } = await samail.sendNotifications({
  template: 'notification',                          // built-in, or a template you created
  recipients: [
    { to: 'a@example.com' },
    { to: 'b@example.com', variables: { title: 'Billing' } },
  ],
  variables: { appName: 'Acme', title: 'Weekly summary', message: 'All good.' },
});
```

One message per recipient, 1–100 recipients per call, per-recipient `variables` merged over the
request-level ones.

## 4. Errors

Every failure is a `SamailApiError` (`packages/sdk/src/errors.ts`):

| Field       | Type                     | Meaning                                                             |
| ----------- | ------------------------ | ------------------------------------------------------------------- |
| `statusCode`| `number`                 | HTTP status, or `0` when no response was received                   |
| `code`      | `SamailErrorCode`        | stable, branch on this                                              |
| `message`   | `string`                 | human-readable, may change                                          |
| `requestId` | `string \| undefined`    | matches `x-request-id`; quote it in a bug report                    |
| `details`   | `{ path, message }[]`    | field-level validation errors (422)                                 |
| `cause`     | `unknown`                | underlying error, when there is one                                 |

`code` is an API code (`BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`,
`UNPROCESSABLE_ENTITY`, `RATE_LIMITED`, `INTERNAL_ERROR`, `UNAVAILABLE`) or one of the client-side
codes `NETWORK_ERROR`, `TIMEOUT`, `INVALID_RESPONSE`.

```ts
import { SamailApiError } from '@samail/sdk';

try {
  await samail.sendOtp({ to: 'user@example.com' });
} catch (error) {
  if (error instanceof SamailApiError) {
    if (error.code === 'RATE_LIMITED') return res.status(429).json({ retry: true });
    if (error.code === 'UNAUTHORIZED') throw new Error('check SAMAIL_API_KEY');
    console.error(error.code, error.statusCode, error.requestId, error.details);
  }
  throw error;
}
```

Client-side codes in detail:

- `UNAUTHORIZED` with `statusCode: 0` — no `apiKey` was configured for an authenticated method.
- `TIMEOUT` — the client's own `timeoutMs` elapsed.
- `NETWORK_ERROR` — `fetch` rejected (DNS, TLS, connection refused), **or** your own `signal` aborted
  the call: only the SDK's timeout maps to `TIMEOUT`.
- `INVALID_RESPONSE` — the response was not JSON, or did not match the contract (for example a proxy
  returned an HTML error page).

## 5. Retries and timeouts

There are **no automatic retries** in the SDK. `timeoutMs` (default 15 s) is the only built-in
resilience; pass your own `signal` to cancel a call:

```ts
await samail.sendMail(input, { signal: AbortSignal.timeout(5_000) });
```

Retry deliberately, and only for codes that are safe to repeat: `TIMEOUT`, `NETWORK_ERROR`,
`RATE_LIMITED`, `UNAVAILABLE`, `INTERNAL_ERROR`. `POST /mail/send` has no idempotency key, so a retry
after an ambiguous timeout can duplicate a message; `sendOtp` is throttled per recipient, so a blind
retry usually turns into a 429. `sendNotifications` queues one message per recipient per call — retrying
it duplicates the whole batch.
