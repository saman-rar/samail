import { lookup as defaultLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Webhook destination policy (handoff gate A).
 *
 * Project owners can point webhooks at any URL they own, which makes the
 * dispatcher an SSRF primitive unless destinations are constrained:
 *
 *  - production destinations must be public HTTPS;
 *  - loopback, private, link-local, CGNAT, reserved, multicast and cloud
 *    metadata addresses are rejected for both IPv4 and IPv6 (including
 *    IPv4-mapped/compatible/NAT64 forms);
 *  - the check runs at registration AND again at every delivery, because DNS
 *    can change between the two;
 *  - delivery connects to the exact address that was validated (no second
 *    resolution), which closes the DNS-rebinding window;
 *  - redirects are never followed.
 *
 * Local receivers are allowed only through the explicit test-only
 * `WEBHOOK_ALLOW_PRIVATE_TARGETS` flag (rejected in production by the env
 * schema).
 */

export interface ResolvedAddress {
  readonly address: string;
  readonly family: number;
}

export interface WebhookUrlPolicy {
  /** Test-only: allow loopback/private/link-local destinations and plain http. */
  readonly allowPrivateTargets: boolean;
}

export class WebhookUrlBlockedError extends Error {
  constructor(reason: string) {
    super(`Webhook destination is not allowed: ${reason}`);
    this.name = 'WebhookUrlBlockedError';
  }
}

export interface ValidatedWebhookUrl {
  readonly url: string;
  readonly hostname: string;
  readonly addresses: readonly ResolvedAddress[];
}

/** Injectable resolver so the guard is unit-testable without real DNS. */
export type WebhookResolver = (hostname: string) => Promise<ResolvedAddress[]>;

const resolveWithDns: WebhookResolver = async (hostname) => {
  const rows = await defaultLookup(hostname, { all: true, verbatim: true });
  return rows.map((row) => ({ address: row.address, family: row.family }));
};

/**
 * Validates a destination URL and resolves it to the addresses that a later
 * connection may use. Throws `WebhookUrlBlockedError` with a human-readable
 * reason; callers map that to 400 (registration) or a failed delivery.
 */
export async function validateWebhookUrl(
  rawUrl: string,
  policy: WebhookUrlPolicy,
  resolver: WebhookResolver = resolveWithDns,
): Promise<ValidatedWebhookUrl> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new WebhookUrlBlockedError('not a valid URL');
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new WebhookUrlBlockedError('only http(s) URLs are supported');
  }
  if (!policy.allowPrivateTargets && url.protocol !== 'https:') {
    throw new WebhookUrlBlockedError('https is required');
  }
  if (url.username !== '' || url.password !== '') {
    throw new WebhookUrlBlockedError('URLs with embedded credentials are not supported');
  }

  // `URL.hostname` keeps the brackets around IPv6 literals.
  const hostname = url.hostname.replace(/^\[/u, '').replace(/\]$/u, '');
  if (hostname.length === 0) {
    throw new WebhookUrlBlockedError('missing hostname');
  }

  const literalFamily = isIP(hostname);
  const addresses: ResolvedAddress[] =
    literalFamily === 0
      ? await resolveSafely(hostname, resolver)
      : [{ address: hostname, family: literalFamily }];

  if (!policy.allowPrivateTargets) {
    const blocked = addresses.find((entry) => !isPublicAddress(entry.address));
    if (blocked) {
      throw new WebhookUrlBlockedError(
        `${hostname} resolves to a non-public address (${blocked.address})`,
      );
    }
  }

  return { url: url.toString(), hostname, addresses };
}

async function resolveSafely(
  hostname: string,
  resolver: WebhookResolver,
): Promise<ResolvedAddress[]> {
  let addresses: ResolvedAddress[];
  try {
    addresses = await resolver(hostname);
  } catch {
    throw new WebhookUrlBlockedError(`cannot resolve ${hostname}`);
  }
  if (addresses.length === 0) {
    throw new WebhookUrlBlockedError(`cannot resolve ${hostname}`);
  }
  return addresses;
}

/**
 * `lookup` implementation for the delivery socket: always returns an address
 * that passed validation, so the connection cannot be rebound to a different
 * address between check and connect.
 */
export function pinnedLookup(
  addresses: readonly ResolvedAddress[],
): (
  hostname: string,
  options: { family?: number; all?: boolean },
  callback: (error: Error | null, address?: string, family?: number) => void,
) => void {
  return (_hostname, options, callback) => {
    const family = options.family ?? 0;
    const candidates = family === 4 || family === 6
      ? addresses.filter((entry) => entry.family === family)
      : [...addresses];
    const chosen = candidates[0] ?? addresses[0];
    if (!chosen) {
      callback(new Error('no validated address available'));
      return;
    }
    callback(null, chosen.address, chosen.family);
  };
}

/** True only for globally routable unicast addresses. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPublicIpv4(address);
  if (family === 6) return isPublicIpv6(address);
  return false;
}

function isPublicIpv4(address: string): boolean {
  const value = ipv4ToInt(address);
  if (value === null) return false;

  // [network, prefix length] — anything inside these blocks is not public.
  const blocked: ReadonlyArray<readonly [number, number]> = [
    [0x00000000, 8], // 0.0.0.0/8 "this network"
    [0x0a000000, 8], // 10.0.0.0/8 private
    [0x64400000, 10], // 100.64.0.0/10 CGNAT
    [0x7f000000, 8], // 127.0.0.0/8 loopback
    [0xa9fe0000, 16], // 169.254.0.0/16 link-local + cloud metadata
    [0xac100000, 12], // 172.16.0.0/12 private
    [0xc0000000, 24], // 192.0.0.0/24 IETF protocol assignments
    [0xc0000200, 24], // 192.0.2.0/24 TEST-NET-1
    [0xc0a80000, 16], // 192.168.0.0/16 private
    [0xc6120000, 15], // 198.18.0.0/15 benchmarking
    [0xc6336400, 24], // 198.51.100.0/24 TEST-NET-2
    [0xcb007100, 24], // 203.0.113.0/24 TEST-NET-3
    [0xe0000000, 4], // 224.0.0.0/4 multicast
    [0xf0000000, 4], // 240.0.0.0/4 reserved (incl. 255.255.255.255)
  ];

  return !blocked.some(([network, bits]) => inIpv4Prefix(value, network, bits));
}

function ipv4ToInt(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;

  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

function inIpv4Prefix(value: number, network: number, bits: number): boolean {
  if (bits === 0) return true;
  const mask = (0xffffffff << (32 - bits)) >>> 0;
  return (value & mask) === (network & mask);
}

function isPublicIpv6(address: string): boolean {
  const groups = parseIpv6(address);
  if (!groups) return false;

  const first = groups[0] ?? 0;
  const second = groups[1] ?? 0;

  // :: and ::1
  if (groups.every((group) => group === 0)) return false;
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return false;

  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d)
  if (groups.slice(0, 5).every((group) => group === 0) && (groups[5] === 0xffff || groups[5] === 0)) {
    return isPublicIpv4(groupsToIpv4(groups[6] ?? 0, groups[7] ?? 0));
  }

  // NAT64 64:ff9b::/96
  if (first === 0x0064 && second === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) {
    return isPublicIpv4(groupsToIpv4(groups[6] ?? 0, groups[7] ?? 0));
  }

  // 6to4 (2002::/16) and Teredo (2001::/32) embed IPv4 addresses in ways that
  // are easy to overlook — treat them as non-public.
  if (first === 0x2002) return false;
  if (first === 0x2001 && second === 0x0000) return false;

  // 2001:db8::/32 documentation
  if (first === 0x2001 && second === 0x0db8) return false;

  // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfe80) return false;
  // fc00::/7 unique local
  if ((first & 0xfe00) === 0xfc00) return false;
  // ff00::/8 multicast
  if ((first & 0xff00) === 0xff00) return false;

  return true;
}

function groupsToIpv4(high: number, low: number): string {
  return `${String(high >> 8)}.${String(high & 0xff)}.${String(low >> 8)}.${String(low & 0xff)}`;
}

/** Expands an IPv6 literal into eight 16-bit groups, or null when malformed. */
function parseIpv6(raw: string): number[] | null {
  let address = raw;
  const zone = address.indexOf('%');
  if (zone >= 0) address = address.slice(0, zone);
  if (address.length === 0) return null;

  // Embedded IPv4 tail (e.g. ::ffff:192.0.2.1) becomes two hex groups.
  if (address.includes('.')) {
    const lastColon = address.lastIndexOf(':');
    if (lastColon < 0) return null;
    const embedded = ipv4ToInt(address.slice(lastColon + 1));
    if (embedded === null) return null;
    const high = ((embedded >>> 16) & 0xffff).toString(16);
    const low = (embedded & 0xffff).toString(16);
    address = `${address.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = address.split('::');
  if (halves.length > 2) return null;

  const [headPart = '', tailPart] = halves;
  const hasEllipsis = halves.length === 2;
  const head = headPart === '' ? [] : headPart.split(':');
  const tail = tailPart === undefined || tailPart === '' ? [] : tailPart.split(':');

  if (!hasEllipsis) {
    if (head.length !== 8) return null;
  } else if (head.length + tail.length > 7) {
    // `::` must stand for at least one group.
    return null;
  }

  const missing = 8 - head.length - tail.length;
  const groups = [...head, ...Array.from({ length: missing }, () => '0'), ...tail];

  const parsed: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/u.test(group)) return null;
    parsed.push(Number.parseInt(group, 16));
  }
  return parsed;
}
