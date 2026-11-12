# Connecting mail clients

**What this covers:** connecting Thunderbird, Outlook and mobile clients to a Samail mailbox over
IMAP and SMTP, the exact settings, the TLS requirement, and which listeners exist.
**Applies to:** Samail 0.1.0, Stalwart v1.1.0 · **Last updated:** 2026-11-11

## 1. Create the mailbox first

Mailboxes are real Stalwart accounts, created in the dashboard under **Mailboxes** (or
`POST /api/v1/mailboxes`):

| Field         | Rule                                                                    |
| ------------- | ----------------------------------------------------------------------- |
| `localPart`   | lower-case letters, digits, dots, dashes, underscores; 1–64 characters  |
| `password`    | at least 8 characters                                                   |
| `quotaMb`     | 1–102400, default 1024 (1 GB)                                           |
| `aliases`     | up to 20 addresses, pushed to Stalwart as aliases on save                    |

The login name is always the **complete address** — `alice@example.com`, not `alice`. That is what the
integration and browser tests authenticate with (`apps/web/e2e/phase4.spec.ts`).

## 2. Settings

Use `MAIL_HOSTNAME` (`mail.example.com` in this documentation), not the dashboard domain, when the two
differ.

| Setting            | IMAP                     | SMTP submission                 |
| ------------------ | ------------------------ | ------------------------------- |
| Server             | `mail.example.com`       | `mail.example.com`              |
| Port               | `993`                    | `587` (STARTTLS) or `465` (TLS) |
| Encryption         | SSL/TLS (implicit)       | STARTTLS on 587, SSL/TLS on 465 |
| Username           | full address             | full address                    |
| Password           | mailbox password         | mailbox password                |
| Authentication     | normal password          | normal password                 |

`993` and `465` are implicit TLS: the client opens TLS immediately. `587` starts in plaintext and
upgrades with `STARTTLS`; the API submits the same way (`secure: false` plus `requireTLS` in
`apps/api/src/mail/mail-transport.service.ts`).

**Do not use port 143.** The production compose file publishes `25`, `465`, `587`, `993` and `4190` —
not `143` — and this repository creates no IMAP listener for it (`infra/docker-compose.prod.yml`,
`infra/scripts/stalwart-configure.mjs`). IMAP is 993 only.

The `submission` listener on 587 is **not** a Stalwart default: `infra/scripts/stalwart-configure.mjs`
creates or repairs it over JMAP (`protocol: "smtp"`, `useTls: true`, `implicitTls: false`) and restarts
the container when it changed. `465` and `993` are default listeners of the image. If a client can
receive but not send, the 587 listener is the first thing to check:

```bash
node infra/scripts/stalwart-configure.mjs --check   # exit 1 = listener or webhook missing
```

## 3. TLS certificate

Clients validate the certificate presented on 993/465/587, so it must cover `MAIL_HOSTNAME`. This
repository does **not** provision a certificate for Stalwart's mail listeners — Caddy's Let's Encrypt
certificate is only used for HTTPS. Point Stalwart at a real certificate before rolling clients out;
[tls-and-proxy.md](./tls-and-proxy.md) covers the two options (DNS-01 inside Stalwart, or importing
Caddy's certificate).

Check what the server actually presents:

```bash
openssl s_client -connect mail.example.com:993 -servername mail.example.com -brief </dev/null
openssl s_client -starttls smtp -connect mail.example.com:587 -servername mail.example.com -brief </dev/null
```

Both should report a verified chain for `mail.example.com`. A self-signed certificate produces a
warning in every client, and some mobile clients refuse to save the account at all.

## 4. Thunderbird

1. **Account Settings → Account Actions → Add Mail Account**.
2. Enter the display name, the full address and the password, then choose **Configure manually** —
   automatic discovery guesses wrong on a self-hosted server.
3. Incoming: `IMAP`, server `mail.example.com`, port `993`, `SSL/TLS`, authentication
   `Normal password`, username = full address.
4. Outgoing: `SMTP`, server `mail.example.com`, port `587`, `STARTTLS`, authentication
   `Normal password`, username = full address.
5. **Re-test**, then **Done**.

If the account is rejected, open the error console before retrying: Thunderbird reports the server's
own message (`authentication failed` versus a certificate error are different problems).

## 5. Outlook (Windows and Microsoft 365)

Use **classic Outlook** (the Win32 client). The new Outlook for Windows manages Microsoft accounts and
may not offer a manual IMAP path; if your build has no **Advanced setup**, use classic Outlook or
Thunderbird for this mailbox.

1. **File → Add Account**, enter the address, choose **Advanced options → Let me set up my account
   manually**.
2. Choose **IMAP**.
3. Incoming mail: `mail.example.com`, `993`, `SSL/TLS`, username = full address, password = mailbox
   password.
4. Outgoing mail: `mail.example.com`, `587`, `STARTTLS`, username = full address.
5. Finish, then send a test message. Outlook may ask again for the SMTP password — it stores incoming
   and outgoing credentials separately.

Microsoft 365 tenants can add this as a connected IMAP account, but the mailbox stays outside Exchange:
no calendar or contact sync, and none of the tenant's mail-flow rules apply to it.

## 6. Mobile

**iOS / iPadOS (Mail).** Settings → Mail → Accounts → Add Account → **Other** → Add Mail Account.
Incoming `IMAP`, host `mail.example.com`, port `993`, SSL on; outgoing `SMTP`, port `587`, STARTTLS
on (or `465` with SSL). Username is the full address on both.

**Android.** The Gmail app accepts it under **Add account → Other**; dedicated clients such as
Thunderbird for Android or K-9 Mail expose the same fields. Use `993`/SSL for IMAP and `587`/STARTTLS
for SMTP; if the client only offers "SSL" for outgoing, choose `465`.

Some clients default to port 143 when adding an IMAP account. If the account hangs on "checking
settings", confirm the port is `993` and not `143`.

## 7. Troubleshooting

| Symptom                                   | Cause / fix                                                                                  |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- |
| `authentication failed`                   | username is not the full address, or the mailbox is disabled (disabling rotates the password) |
| Certificate warning on connect            | no certificate for `MAIL_HOSTNAME` is installed in Stalwart — see §3                          |
| IMAP times out                            | port 993 closed in the firewall, or the client was configured for 143                        |
| Mail arrives but cannot be sent           | 587 listener missing (`stalwart-configure.mjs --check`), or 587/465 blocked in the firewall    |
| `STARTTLS` fails on 587                   | the listener was created with implicit TLS, or a proxy terminates TLS in front of Stalwart    |
| Password works in webmail but not in a client | webmail uses JMAP with the same credentials — check the client's username field first     |

Webmail at `https://<APP_DOMAIN>/mail` uses the same mailbox credentials and is the quickest way to
prove an account works before debugging a desktop client. A reset from the dashboard
(`POST /api/v1/mailboxes/:id/password`) takes effect immediately for IMAP, SMTP and webmail.
