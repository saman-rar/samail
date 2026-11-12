import type { HealthResponse } from '@samail/contracts';

/** Result of a health probe, shaped for both the RSC page and the BFF route. */
export interface HealthResult {
  ok: boolean;
  health: HealthResponse | null;
  error: string | null;
  latencyMs: number;
  checkedAt: string;
}
