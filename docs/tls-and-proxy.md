# TLS and the reverse proxy

**What this covers:** how HTTPS, SMTP/IMAP TLS and the proxy are arranged in the production
compose file, and the one decision you have to make about which service owns the certificate.

## The layout

```
                    :80/:443                :25 :465 :587 :993 :4190
                       │                              │
                   ┌───▼────┐                  ┌──────▼──────┐
   browser ───────▶│ Caddy  │                  │  Stalwart   │◀── mail clients, MX
                   └───┬────┘                  └─────────────┘
             ┌─────────┴─────────┐                    ▲
        /api/* │             │ everything else        │ plain HTTP :8080
         ┌─────▼─────┐   ┌───▼────┐                   │
         │    api    │   │  web   │            proxied by Caddy on
         └───────────┘   └────────┘            the MAIL_HOSTNAME site
```

- **Caddy** is the only public HTTP entry point. It obtains and renews certificates for
  `APP_DOMAIN` and `MAIL_HOSTNAME` automatically (ACME `http-01`/`tls-alpn-01` on ports 80/443).
- `/api/*` is proxied to the API on port 4000, everything else to the web app on 3000, so the
  browser talks to **one origin** — no CORS preflight, first-party cookies.
- **Stalwart** keeps the mail ports published and is reached over plain HTTP internally
  (`STALWART_BASE_URL=http://stalwart:8080`); its own UI/JMAP surface is published at
  `https://$MAIL_HOSTNAME` through Caddy.

## The certificate decision for mail protocols

SMTP, IMAP and ManageSieve need a certificate *inside* Stalwart. Because Caddy already owns ports
80 and 443 on this host, Stalwart cannot use the HTTP-01 or TLS-ALPN-01 challenges. Two workable
options:

### Option A — DNS-01 in Stalwart (recommended, no port conflict)

TLS is configured per listener (`useTls`, `tlsImplicit`), and the certificate is an object of type
`Certificate` backed by an `AcmeProvider`. Configure it in the admin UI at
`https://$MAIL_HOSTNAME` under **Settings → TLS**, using a DNS-01 challenge so no HTTP port is
needed:

- Provider: your DNS host (Cloudflare token, or RFC 2136 with a TSIG key — see the Stalwart docs
  for `AcmeProvider` fields).
- Domains: `$MAIL_HOSTNAME`.
- Mark the resulting certificate as the default (`defaultCertificateId` on the server settings) so
  clients that send no SNI still get a valid certificate.

With DNS-01, renewal happens entirely inside Stalwart and never touches Caddy.

### Option B — import the certificate Caddy obtained

If you would rather keep one issuing authority, copy Caddy's certificate into Stalwart as a
`Certificate` object (certificate + private key) and repeat on renewal. Simpler to reason about,
but it is a manual step every ~60 days, so only use it if DNS-01 is impossible.

> Both options are administered through Stalwart's own admin UI/JMAP — this repository does not
> template those objects, because they depend on your DNS provider and credentials.

## Checklist

1. `APP_DOMAIN` and `MAIL_HOSTNAME` resolve to the host (A/AAAA records) **before** starting Caddy,
   otherwise issuance fails and Caddy retries with backoff.
2. Ports 80 and 443 are reachable from the internet for the ACME challenge.
3. `ACME_EMAIL` is a mailbox you actually read — expiry notices go there.
4. After the stack is up: `docker compose -f infra/docker-compose.prod.yml logs -f caddy` should
   show `certificate obtained successfully`.
5. Test the mail side: `openssl s_client -connect MAIL_HOSTNAME:993 -servername MAIL_HOSTNAME`
   should return a certificate for that name, not a self-signed one.
6. Test submission: `openssl s_client -starttls smtp -connect MAIL_HOSTNAME:587`.

## Local or air-gapped deployments

Caddy cannot obtain a public certificate for `localhost`. For a lab deployment, uncomment
`local_certs` in `infra/caddy/Caddyfile`: Caddy then issues from its own local CA (browsers will
warn until you trust that CA). Mail clients will likewise need to accept the certificate.

## What is not automated here

- DNS records (see [dns-and-deliverability.md](./dns-and-deliverability.md)).
- The Stalwart certificate objects described above.
- Firewall rules — open 25, 80, 443, 465, 587, 993 and 4190, and make sure your provider does not
  block 25 outbound (many do; ask them to unblock it or relay through a smarthost).
