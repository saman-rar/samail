# Phase 4 — Webmail

**Date:** 2026-11-11
**Status:** complete. All four sub-systems work against the real stack: the JMAP proxy, sending with
attachments, server push, and the three-pane browser client.

---

## 1. What was built

### 1.1 Per-mailbox JMAP proxy (`apps/api/src/webmail/`)

| Endpoint                                                                    | Behaviour                                                                                                                                                      |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /mail/session`                                                        | Exchanges **mailbox credentials** for a 12 h mail token. The password is verified against Stalwart itself, so the API never trusts a caller-supplied identity. |
| `GET /mail/folders?mailboxId=`                                              | `Mailbox/get` with role, parent, sort order, `totalEmails`, `unreadEmails`                                                                                     |
| `GET /mail/emails?mailboxId=&folderId=&text=&page=&limit=&collapseThreads=` | `Email/query` + `Email/get` in one POST via a `#ids` reference; `calculateTotal: true`; `receivedAt` desc                                                      |
| `GET /mail/emails/:id?mailboxId=`                                           | `Email/get` with `fetchTextBodyValues`/`fetchHTMLBodyValues`, decoded bodies, attachment metadata                                                              |
| `PATCH /mail/emails/:id?mailboxId=`                                         | `Email/set` **patch paths** (`keywords/$seen`, `keywords/$flagged`, `mailboxIds/<id>`)                                                                         |
| `DELETE /mail/emails/:id?mailboxId=`                                        | `Email/set` destroy                                                                                                                                            |
| `POST /mail/submit`                                                         | Creates the message in Drafts, submits it with `EmailSubmission/set`, and `onSuccessUpdateEmail` moves it to Sent and drops `$draft`                           |
| `POST /mail/attachments?mailboxId=&name=&type=`                             | Raw bytes → Stalwart `uploadUrl`, returns `{blobId,type,size}`                                                                                                 |
| `GET /mail/blobs/:blobId?mailboxId=&name=&type=`                            | Streams the blob back with `Content-Disposition`                                                                                                               |

**Auth.** `MailAuthGuard` accepts either a dashboard access token (project members, checked through
`ProjectsService.assertRole`) or a mail token, which is bound to one mailbox: a mail token presented
for a different mailbox is rejected with 403. `POST /mail/session` is the only anonymous route.

**Sessions** are cached in Redis for 10 minutes and the advertised `apiUrl`/`uploadUrl`/`downloadUrl`
are rewritten to `STALWART_BASE_URL`, because Stalwart builds them from `STALWART_PUBLIC_URL` or the
server hostname rather than the request host.

### 1.2 Push (`mail-push.gateway.ts`, `mail-push.service.ts`, `mail-io.adapter.ts`)

- Socket.IO namespace `/mail`, JWT auth in the handshake middleware (so a bad token surfaces as
  `connect_error`, not a bare disconnect), room per mailbox, event `mail:push`.
- One upstream feed per mailbox, refcounted across tabs: Stalwart's JMAP event source
  (`/jmap/eventsource/?types=*&closeafter=no&ping=30`), SSE frames parsed by a pure function.
- Fallback: after three failed attempts the subscription polls `Mailbox/get` every 10 s and emits
  `unread` when the unread total moves. A later subscriber retries SSE first.
- `ConfiguredIoAdapter` gives the Socket.IO server its own CORS allow-list — Fastify's `enableCors`
  never reached it, which is why the handshake failed from a browser on a different origin.

### 1.3 Browser client (`apps/web/src/app/(mail)/mail`, `components/mail/*`)

- `/mail/login`: mailbox email + password, verbatim API errors, session in `sessionStorage`.
- `/mail`: folder sidebar (role icons, unread badges, totals), message list (search, threads toggle,
  pagination, unread/flag/attachment markers), reading pane (sandboxed iframe with links forced to
  `_blank`, `<pre>` fallback for text), toolbar (reply, reply-all, forward, read/unread, flag, move,
  delete, refresh).
- Compose: to/cc/bcc, subject, body, attachments uploaded before send, reply/reply-all prefill with
  quoting and `inReplyTo`/`references`, forward prefilled without threading.
- Shortcuts: `j`/`k`, `Enter`, `r`, `c`, `Escape`, `Delete`, suppressed inside inputs and
  contenteditable areas.
- Push drives refetching; a 10 s folder poll covers disconnected sockets.

---

## 2. Test results

| Step        | Command                              | Result                                 |
| ----------- | ------------------------------------ | -------------------------------------- |
| Types       | `pnpm typecheck`                     | **7/7 tasks**                          |
| Lint        | `pnpm lint`                          | **5/5 tasks**                          |
| Unit        | `pnpm test`                          | **77 API tests** (9 suites), 6/6 tasks |
| Build       | `pnpm build`                         | **5/5 tasks**                          |
| Integration | `pnpm test:integration`              | **42/42** across 8 suites              |
| Browser e2e | `pnpm --filter @samail/web test:e2e` | **3/3** (phase2, phase3, phase4)       |
| Formatting  | `pnpm format:check`                  | clean                                  |

New integration coverage, all against real Stalwart:

- `webmail.integration.spec.ts` (6): folders/counters, paginated list + search, decoded bodies,
  `$seen`/`$flagged` patch, move to Trash + permanent destroy, 401/404 paths.
- `webmail-send.integration.spec.ts` (5): wrong credentials → 401, mail token bound to one mailbox →
  403, attachment upload + self-send, Sent copy without `$draft`, delivery to INBOX with a working
  attachment download (bytes compared).
- `mail-push-e2e.integration.spec.ts` (2): socket rejects a bad token; a real delivery produces a
  `stateChange` on a connected socket within seconds.
- `mail-push-live.integration.spec.ts` (3): raw Engine.IO handshake, namespace accept/reject,
  foreign-origin rejection.

`e2e/phase4.spec.ts` — **two real mailboxes**: user2 sends over SMTP (nodemailer), user1's open tab
shows the message **without a single document load** (the counter is asserted to stay 0), user1 opens
it, replies in the UI, and the reply is read from user2's INBOX over IMAP (imapflow).

---

## 3. Deviations and fixes worth recording

| #   | Finding                                                                                                                                  | Resolution                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1   | `POST /api/v1/mail/send` already existed for transactional sending                                                                       | Webmail submission uses `/mail/submit`                                      |
| 2   | `Identity/get` and `EmailSubmission/set` need `urn:ietf:params:jmap:submission` in `using`                                               | Added to the method-call envelope                                           |
| 3   | `bodyProperties` restricts the fields of `attachments[]`, so `blobId`/`name` vanished                                                    | Now requests `partId, blobId, size, name, type, charset, disposition, cid`  |
| 4   | Stalwart answers a submission with `updated` (id derived from the email), not `created`                                                  | `submissionId` reads `created` then `updated`                               |
| 5   | `types=state` on the event source returns **HTTP 400**; `state` is the emitted frame name, not an accepted type                          | `types=*`, and non-`state` frames are ignored                               |
| 6   | A client's `connect` fires before the server has opened the upstream stream, so a change in that window was lost (measured: 2 of 3 runs) | `acquire()` publishes one catch-up `stateChange`; 3/3 runs green afterwards |
| 7   | Socket.IO does not inherit Fastify's CORS — the browser handshake was blocked                                                            | `ConfiguredIoAdapter` passes `corsOrigins` to `createIOServer`              |
| 8   | The test-run API served a stale `dist/` from before the gateway existed                                                                  | Rebuilt; `pnpm test:e2e` now needs `pnpm build` first (documented below)    |

---

## 4. Known gaps (not claimed as done)

- **Drafts are not persisted** as a user-visible draft: compose sends directly; the draft created
  during submission is transient. No "save draft" button.
- **No threaded conversation view**: `collapseThreads` collapses the list to one row per thread, but
  opening a row shows that message only, not the whole thread.
- **No attachment preview** (images/PDFs download, they do not render inline).
- **Search is Stalwart's `text` semantics** (≤ 8 whitespace tokens, all must match across
  headers/body/attachments) — no phrase or field-scoped syntax in the UI.
- **Single-process push refcount**: two API instances would open two upstream streams per mailbox.
  Correct for one instance, needs Redis coordination before horizontal scaling.
- **No rich-text composer**: plain text plus optional HTML is sent as typed; the body field is text.
- Narrow/mobile viewports are not designed for.

## 5. Running the suites

```bash
pnpm build                        # the Playwright API server runs dist/main.js
pnpm typecheck && pnpm lint && pnpm test
cd apps/api && pnpm test:integration   # needs Postgres, Redis, Stalwart; frees :4000 first
pnpm --filter @samail/web test:e2e  # starts API + web on :3100
```

Integration and e2e runs share Redis with the dev stack, so an API left listening on `:4000` will
consume queue jobs meant for the tests. Stop it first.
