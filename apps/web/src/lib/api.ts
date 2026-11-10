import { HealthResponseSchema } from '@mailstack/contracts';

import type { HealthResult } from './types';

/**
 * Server-side API base URL. Inside Docker this points at the internal service
 * name (http://api:4000); locally it falls back to 127.0.0.1 — not `localhost`,
 * which the Next server process may resolve to ::1 while the API binds 0.0.0.0.
 */
export function serverApiBaseUrl(): string {
  return process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://127.0.0.1:4000';
}

const HEALTH_TIMEOUT_MS = 4000;

/**
 * Probes the API's `/health` endpoint. Never throws: the dashboard must render
 * even when the API is down, showing the failure instead of a stack trace.
 */
export async function fetchHealth(): Promise<HealthResult> {
  const baseUrl = serverApiBaseUrl();
  const startedAt = performance.now();

  try {
    const response = await fetch(`${baseUrl}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      headers: { accept: 'application/json' },
    });
    const latencyMs = Math.round(performance.now() - startedAt);

    if (!response.ok) {
      return {
        ok: false,
        health: null,
        error: `API responded with HTTP ${response.status}`,
        latencyMs,
        checkedAt: new Date().toISOString(),
      };
    }

    const parsed = HealthResponseSchema.safeParse(await response.json());
    if (!parsed.success) {
      return {
        ok: false,
        health: null,
        error: 'API response did not match the health contract',
        latencyMs,
        checkedAt: new Date().toISOString(),
      };
    }

    return {
      ok: parsed.data.status === 'ok',
      health: parsed.data,
      error: parsed.data.status === 'ok' ? null : 'API reports a degraded dependency',
      latencyMs,
      checkedAt: new Date().toISOString(),
    };
  } catch (error) {
    return {
      ok: false,
      health: null,
      error: error instanceof Error ? error.message : 'Unknown error contacting the API',
      latencyMs: Math.round(performance.now() - startedAt),
      checkedAt: new Date().toISOString(),
    };
  }
}
