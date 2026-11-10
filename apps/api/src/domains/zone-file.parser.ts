import type { DnsRecordType } from '@mailstack/contracts';

export interface ParsedDnsRecord {
  type: Extract<DnsRecordType, 'MX' | 'SPF' | 'DKIM' | 'DMARC' | 'PTR'>;
  /** DNS name without the trailing dot. */
  name: string;
  /** Record content (MX: "10 mail.example.com.", TXT: the text). */
  value: string;
}

const ZONE_LINE = /^(\S+)\s+(?:IN\s+)?([A-Z0-9]+)\s+(.+)$/i;

/** Joins the quoted chunks of a TXT record and unescapes `\"` / `\\`. */
function txtValue(raw: string): string {
  const quoted = raw.match(/"(?:[^"\\]|\\.)*"/g);
  if (!quoted) return raw.trim();
  return quoted.map((chunk) => chunk.slice(1, -1).replace(/\\(.)/g, '$1')).join('');
}

function normalizeName(name: string): string {
  return name.replace(/\.$/, '').toLowerCase();
}

/**
 * Extracts the records a mail domain needs from the zone file Stalwart
 * generates for it (`Domain.dnsZoneFile`).
 *
 * Stalwart manages DKIM keys automatically and rotates them, so the zone file —
 * not our database — is the authoritative source for the expected values.
 */
export function parseZoneFile(zoneFile: string, domain: string): ParsedDnsRecord[] {
  const apex = normalizeName(domain);
  const records = new Map<string, ParsedDnsRecord>();

  for (const rawLine of zoneFile.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('$')) continue;

    const match = ZONE_LINE.exec(line);
    if (!match) continue;

    const name = normalizeName(match[1] ?? '');
    const type = (match[2] ?? '').toUpperCase();
    const rawValue = (match[3] ?? '').trim();

    if (type === 'MX' && name === apex) {
      records.set(`MX:${name}`, { type: 'MX', name, value: rawValue });
      continue;
    }

    if (type !== 'TXT') continue;

    const value = txtValue(rawValue);

    if (name === apex && /^v=spf1(\s|$)/i.test(value)) {
      records.set(`SPF:${name}`, { type: 'SPF', name, value });
      continue;
    }

    if (name === `_dmarc.${apex}`) {
      records.set(`DMARC:${name}`, { type: 'DMARC', name, value });
      continue;
    }

    if (name.endsWith(`._domainkey.${apex}`)) {
      records.set(`DKIM:${name}`, { type: 'DKIM', name, value });
    }
  }

  return [...records.values()];
}

/** "v1-ed25519-20261110._domainkey.example.com" -> "v1-ed25519-20261110" */
export function dkimSelectorOf(record: ParsedDnsRecord): string | null {
  if (record.type !== 'DKIM') return null;
  const [selector] = record.name.split('._domainkey.');
  return selector && selector.length > 0 ? selector : null;
}

/** Extracts the base64 public key from `v=DKIM1; k=rsa; p=...`. */
export function dkimPublicKeyOf(record: ParsedDnsRecord): string | null {
  if (record.type !== 'DKIM') return null;
  const match = /(?:^|;)\s*p=([^;]+)/i.exec(record.value);
  return match?.[1]?.trim() ?? null;
}

/** "10 mail.example.com." -> "mail.example.com" */
export function mxHostOf(value: string): string {
  const host = value.trim().split(/\s+/).pop() ?? '';
  return normalizeName(host);
}
