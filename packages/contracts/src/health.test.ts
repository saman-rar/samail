import { describe, expect, it } from 'vitest';

import { HealthResponseSchema } from './health';

const validHealth = {
  status: 'ok',
  db: 'ok',
  dbLatencyMs: 3.2,
  version: '0.1.0',
  uptimeSeconds: 42,
  timestamp: '2026-11-10T09:00:00.000Z',
};

describe('HealthResponseSchema', () => {
  it('accepts a healthy payload', () => {
    expect(HealthResponseSchema.parse(validHealth)).toEqual(validHealth);
  });

  it('accepts a missing latency measurement', () => {
    const parsed = HealthResponseSchema.parse({ ...validHealth, dbLatencyMs: null });
    expect(parsed.dbLatencyMs).toBeNull();
  });

  it('rejects an unknown database status', () => {
    const result = HealthResponseSchema.safeParse({ ...validHealth, db: 'slow' });
    expect(result.success).toBe(false);
  });

  it('rejects a non-ISO timestamp', () => {
    const result = HealthResponseSchema.safeParse({ ...validHealth, timestamp: 'yesterday' });
    expect(result.success).toBe(false);
  });

  it('rejects a negative latency', () => {
    const result = HealthResponseSchema.safeParse({ ...validHealth, dbLatencyMs: -1 });
    expect(result.success).toBe(false);
  });
});
