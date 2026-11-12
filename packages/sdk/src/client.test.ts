import { describe, expect, it, vi } from 'vitest';

import { SamailApiError } from './errors';
import { SamailClient } from './client';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const healthy = {
  status: 'ok',
  db: 'ok',
  dbLatencyMs: 2.5,
  version: '0.1.0',
  uptimeSeconds: 12,
  timestamp: '2026-11-10T09:00:00.000Z',
};

describe('SamailClient', () => {
  it('rejects an empty baseUrl', () => {
    expect(() => new SamailClient({ baseUrl: '  ' })).toThrow(TypeError);
  });

  it('parses a healthy response and trims trailing slashes', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(healthy));
    const client = new SamailClient({ baseUrl: 'http://api.test/', fetch: fetchImpl });

    await expect(client.health()).resolves.toEqual(healthy);
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://api.test/health',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('maps API error payloads onto SamailApiError', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        {
          statusCode: 429,
          code: 'RATE_LIMITED',
          message: 'Too many requests',
          requestId: 'req_123',
          timestamp: '2026-11-10T09:00:00.000Z',
        },
        429,
      ),
    );
    const client = new SamailClient({ baseUrl: 'http://api.test', fetch: fetchImpl });

    await expect(client.health()).rejects.toMatchObject({
      name: 'SamailApiError',
      statusCode: 429,
      code: 'RATE_LIMITED',
      requestId: 'req_123',
    });
  });

  it('reports network failures with a stable code', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const client = new SamailClient({ baseUrl: 'http://api.test', fetch: fetchImpl });

    const error = await client.health().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(SamailApiError);
    expect((error as SamailApiError).code).toBe('NETWORK_ERROR');
  });

  it('rejects payloads that do not match the contract', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ status: 'ok' }));
    const client = new SamailClient({ baseUrl: 'http://api.test', fetch: fetchImpl });

    await expect(client.health()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});
