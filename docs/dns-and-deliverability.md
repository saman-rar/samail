# DNS and deliverability

**What this covers:** the DNS records a Samail domain needs, where the authoritative values come
from, how to check them with `dig`, and what to fix when mail lands in spam.
**Applies to:** Samail 0.1.0, Stalwart v1.1.0 · **Last updated:** 2026-11-11

## 1. Where the values come from

Stalwart generates and rotates the DKIM keys for each domain, so **the mail server — not this
document and not the database — is the source of truth**. The API reads Stalwart's zone file and
stores one row per record (`apps/api/src/domains/zone-file.parser.ts`).

Read them from the API (`$ACCESS_TOKEN` is the dashboard token from
[api-reference.md](./api-reference.md) §8):

```bash
curl -s https://mail.example.com/api/v1/domains/<domain-id> \
  -H "authorization: Bearer $ACCESS_TOKEN" \
  | jq -r '.records[] | [.type, .name, .expectedValue] | @tsv'
```

The same table is on the dashboard's **Domains** page: type, name, value, status and a copy button per
row. Publish exactly what that table shows; selector names contain a date and change when Stalwart
rotates a key.

## 2. What to publish

| Type      | Name                                    | Value                                                                 | Purpose                     |
| --------- | --------------------------------------- | --------------------------------------------------------------------- | --------------------------- |
| `MX`      | `example.com`                           | `10 mail.example.com.`                                                | inbound mail                |
| `TXT`     | `example.com`                           | `v=spf1 mx -all`                                                      | which hosts may send        |
| `TXT`     | `v1-ed25519-<date>._domainkey.example.com` | `v=DKIM1; k=ed25519; h=sha256; p=<base64 key>`                     | DKIM, ed25519 signature     |
| `TXT`     | `v1-rsa-<date>._domainkey.example.com`  | `v=DKIM1; k=rsa; p=<base64 key>`                                      | DKIM, RSA signature         |
| `TXT`     | `_dmarc.example.com`                    | `v=DMARC1; p=reject; rua=mailto:postmaster@example.com`               | DMARC policy and reports    |
| `PTR`     | reverse zone of the server's IPv4       | `mail.example.com`                                                    | forward-confirmed rDNS      |

Two DKIM rows are normal: Stalwart normally publishes one signature per key type — an `ed25519`
selector and an `RSA` selector — and rotates them independently. The API stores one of them in
`dkimSelector` for display, but `records[]` lists every DKIM record: publish every row it returns. If
only one row appears (an older domain, or a server with one signature configured), publish that one.

The `PTR` row is advisory. It is created from `MAIL_HOSTNAME` for guidance and checked live, but it is
not part of the pass/fail set: `CORE_RECORD_TYPES` in `apps/api/src/domains/domains.service.ts` is
`MX`, `SPF`, `DKIM`, `DMARC`.

## 3. Publish step by step

1. **A records first.** `mail.example.com` must resolve to the host before Caddy can obtain a
   certificate; the MX and DKIM records are useless if nothing answers on 25.
2. **MX** at the domain apex, priority `10`, target `MAIL_HOSTNAME`.
3. **SPF** as a single TXT record at the apex. If a TXT record already exists there, merge — two SPF
   records is a permanent error.
4. **Both DKIM records**, at the exact selector names from the API. Some providers split long TXT
   values into chunks; the verifier joins the chunks of one record, so do not split it into two
   separate records.
5. **DMARC** at `_dmarc`. The generated policy is `p=reject`; if you want a monitoring period, note
   that verification compares the TXT value **exactly**, so a hand-written `p=none` shows `FAIL`
   until it matches the generated value again.
6. **PTR**: set the reverse DNS of the host's public IPv4 at your hosting provider, not at your DNS
   registrar. It must resolve back to `MAIL_HOSTNAME`.

## 4. Verification checklist

Run these after the TTL of the records you changed:

```bash
dig +short MX example.com
dig +short TXT example.com
dig +short TXT _dmarc.example.com
dig +short TXT "<ed25519-selector>._domainkey.example.com"
dig +short TXT "<rsa-selector>._domainkey.example.com"
dig +short A mail.example.com
dig +short -x 203.0.113.10
```

| Command                    | Expected                                                              |
| -------------------------- | --------------------------------------------------------------------- |
| MX                         | `10 mail.example.com.`                                                |
| apex TXT                   | exactly one `"v=spf1 mx -all"`                                        |
| `_dmarc` TXT               | one `"v=DMARC1; p=reject; rua=mailto:postmaster@example.com"`         |
| DKIM TXT                   | one record per selector, starting `v=DKIM1;`                          |
| A                          | the host's public IPv4                                                |
| `-x`                       | `mail.example.com.`                                                   |

Then re-run verification from the dashboard (**Verify**) or:

```bash
curl -s -X POST https://mail.example.com/api/v1/domains/<domain-id>/verify \
  -H "authorization: Bearer $ACCESS_TOKEN" | jq
```

The lookups are live, not cached: the response carries per-record `status` and `actualValue` (what
DNS returned), and the domain becomes `VERIFIED` only when every core record is `PASS`, otherwise
`FAILED`. `actualValue` is the fastest way to see a typo — it shows the record that is actually
published.

## 5. Optional next steps

Neither is implemented by this repository; both are safe to add once mail flows.

**TLS-RPT** — reports about TLS failures on inbound SMTP:

```dns
_smtp._tls.example.com.  TXT  "v=TLSRPTv1; rua=mailto:tlsrpt@example.com"
```

**MTA-STS** — two parts: a TXT record that points at a policy, and an HTTPS policy file.

```dns
_mta-sts.example.com.  TXT  "v=STSv1; id=20261111T000000"
```

```text
# https://mta-sts.example.com/.well-known/mta-sts.txt
version: STSv1
mode: testing
mx: mail.example.com
max_age: 86400
```

Caddy in this repository serves only `APP_DOMAIN` and `MAIL_HOSTNAME`
(`infra/caddy/Caddyfile`); `mta-sts.<domain>` needs its own site block and certificate before the
policy is reachable. Start with `mode: testing` and move to `enforce` after a week of clean reports.

## 6. Why mail ends up in spam

| Cause                                    | Symptom / fix                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------- |
| No PTR, or PTR ≠ `MAIL_HOSTNAME`          | Large providers reject or score down; set rDNS at the hosting provider                            |
| Outbound port 25 blocked                  | Stalwart accepts the message but nothing arrives; delivery eventually defers or fails — ask the provider to unblock or relay |
| DKIM missing or stale after key rotation  | `dkim=none`/`fail` in received headers; publish the current selectors, re-verify                   |
| SPF does not cover the sending host       | `spf=softfail`; the generated `v=spf1 mx -all` covers `MAIL_HOSTNAME` only                        |
| DMARC alignment broken                    | `From:` on a domain that is not registered in Samail is rejected outright; through another relay, alignment can fail silently |
| New IP with no reputation                 | Expect throttling for the first days; warm up volume gradually                                    |
| IP on a blocklist                         | Check the IP at your blocklist of choice; request delisting after fixing the cause                |
| Content signals                           | Image-only HTML, URL shorteners, mismatched `From`/`Reply-To`, missing plain-text part            |
| Forwarding breaks SPF                     | Forwarded mail fails SPF at the final hop; DMARC then relies on DKIM surviving the forward        |

Samail does not add `List-Unsubscribe` headers or manage subscription lists — for bulk mail, add the
headers in your template yourself. Transactional volume is what this stack is built for.
