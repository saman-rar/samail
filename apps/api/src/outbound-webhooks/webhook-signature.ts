import { createHmac, timingSafeEqual } from 'node:crypto';

/** Header carrying the signature. `t` is the unix timestamp, `v1` the HMAC. */
export const SIGNATURE_HEADER = 'x-samail-signature';
/** How far the timestamp may drift before a receiver should reject it. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export interface ParsedSignature {
  timestamp: number;
  signature: string;
}

/** `<timestamp>.<body>` is the signed string: it binds the payload to its time. */
export function signingPayload(timestamp: number, body: string): string {
  return `${timestamp}.${body}`;
}

export function signPayload(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(signingPayload(timestamp, body)).digest('hex');
}

export function signatureHeader(secret: string, body: string, now: Date = new Date()): string {
  const timestamp = Math.floor(now.getTime() / 1000);
  return `t=${timestamp},v1=${signPayload(secret, timestamp, body)}`;
}

export function parseSignatureHeader(header: string | undefined): ParsedSignature | null {
  if (!header) return null;

  const parts = new Map(
    header
      .split(',')
      .map((part) => part.trim().split('='))
      .filter((pair): pair is [string, string] => pair.length === 2)
      .map(([key, value]) => [key, value]),
  );

  const timestamp = Number(parts.get('t'));
  const signature = parts.get('v1');

  if (!Number.isFinite(timestamp) || !signature) return null;
  return { timestamp, signature };
}

export interface VerifyResult {
  valid: boolean;
  reason?: 'missing' | 'malformed' | 'stale' | 'mismatch';
}

/** Constant-time verification, shared with the integration tests and receivers. */
export function verifySignature(
  secret: string,
  body: string,
  header: string | undefined,
  options: { now?: Date; toleranceSeconds?: number } = {},
): VerifyResult {
  if (!header) return { valid: false, reason: 'missing' };

  const parsed = parseSignatureHeader(header);
  if (!parsed) return { valid: false, reason: 'malformed' };

  const now = options.now ?? new Date();
  const tolerance = options.toleranceSeconds ?? SIGNATURE_TOLERANCE_SECONDS;
  if (Math.abs(now.getTime() / 1000 - parsed.timestamp) > tolerance) {
    return { valid: false, reason: 'stale' };
  }

  const expected = Buffer.from(signPayload(secret, parsed.timestamp, body), 'utf8');
  const received = Buffer.from(parsed.signature, 'utf8');

  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return { valid: false, reason: 'mismatch' };
  }

  return { valid: true };
}
