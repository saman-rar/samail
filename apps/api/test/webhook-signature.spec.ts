import { endpointWants } from '../src/outbound-webhooks/webhook-events';
import {
  parseSignatureHeader,
  signPayload,
  signatureHeader,
  verifySignature,
} from '../src/outbound-webhooks/webhook-signature';

const SECRET = 'a'.repeat(64);
const BODY = JSON.stringify({ id: 'del_1', event: 'message.delivered', data: { ok: true } });
const NOW = new Date('2026-11-11T10:00:00.000Z');

describe('webhook signatures', () => {
  it('signs <timestamp>.<body> with HMAC-SHA256', () => {
    const timestamp = Math.floor(NOW.getTime() / 1000);

    expect(signPayload(SECRET, timestamp, BODY)).toBe(signPayload(SECRET, timestamp, BODY));
    expect(signPayload(SECRET, timestamp, BODY)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('builds a header carrying the timestamp and the signature', () => {
    const header = signatureHeader(SECRET, BODY, NOW);
    const timestamp = Math.floor(NOW.getTime() / 1000);
    const parsed = parseSignatureHeader(header);

    expect(header.startsWith(`t=${timestamp},v1=`)).toBe(true);
    expect(parsed).toEqual({
      timestamp,
      signature: signPayload(SECRET, timestamp, BODY),
    });
  });

  it('accepts a fresh, correct signature', () => {
    const header = signatureHeader(SECRET, BODY, NOW);

    expect(verifySignature(SECRET, BODY, header, { now: NOW })).toEqual({ valid: true });
  });

  it('rejects a tampered body', () => {
    const header = signatureHeader(SECRET, BODY, NOW);
    const tampered = BODY.replace('true', 'false');

    expect(verifySignature(SECRET, tampered, header, { now: NOW })).toEqual({
      valid: false,
      reason: 'mismatch',
    });
  });

  it('rejects a signature made with another secret', () => {
    const header = signatureHeader('b'.repeat(64), BODY, NOW);

    expect(verifySignature(SECRET, BODY, header, { now: NOW })).toEqual({
      valid: false,
      reason: 'mismatch',
    });
  });

  it('rejects a replayed signature outside the tolerance window', () => {
    const header = signatureHeader(SECRET, BODY, NOW);
    const later = new Date(NOW.getTime() + 301_000);

    expect(verifySignature(SECRET, BODY, header, { now: later })).toEqual({
      valid: false,
      reason: 'stale',
    });
  });

  it('rejects a re-signed timestamp with the old digest', () => {
    const header = signatureHeader(SECRET, BODY, NOW);
    const [, digest] = header.split('v1=');
    const moved = `t=${Math.floor(NOW.getTime() / 1000) + 10},v1=${digest}`;

    expect(verifySignature(SECRET, BODY, moved, { now: NOW })).toEqual({
      valid: false,
      reason: 'mismatch',
    });
  });

  it('reports missing and malformed headers distinctly', () => {
    expect(verifySignature(SECRET, BODY, undefined, { now: NOW })).toEqual({
      valid: false,
      reason: 'missing',
    });
    expect(verifySignature(SECRET, BODY, 'garbage', { now: NOW })).toEqual({
      valid: false,
      reason: 'malformed',
    });
  });

  it('tolerates extra header parameters', () => {
    const header = signatureHeader(SECRET, BODY, NOW);

    expect(verifySignature(SECRET, BODY, `${header},v0=legacy`, { now: NOW })).toEqual({
      valid: true,
    });
  });
});

describe('endpoint subscriptions', () => {
  it('matches an explicit event', () => {
    expect(endpointWants(['message.delivered'], 'message.delivered')).toBe(true);
  });

  it('ignores events the endpoint did not subscribe to', () => {
    expect(endpointWants(['message.delivered'], 'message.bounced')).toBe(false);
  });

  it('treats * as every event', () => {
    expect(endpointWants(['*'], 'message.failed')).toBe(true);
  });
});
