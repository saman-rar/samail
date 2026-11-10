import { z } from 'zod';

export const HealthStatusSchema = z.enum(['ok', 'degraded']);
export type HealthStatus = z.infer<typeof HealthStatusSchema>;

export const DatabaseStatusSchema = z.enum(['ok', 'error']);
export type DatabaseStatus = z.infer<typeof DatabaseStatusSchema>;

/**
 * Shape of `GET /health`. Kept deliberately small: it is consumed by the
 * dashboard, the SDK and container health probes.
 */
export const HealthResponseSchema = z.object({
  status: HealthStatusSchema,
  db: DatabaseStatusSchema,
  dbLatencyMs: z.number().nonnegative().nullable(),
  version: z.string().min(1),
  uptimeSeconds: z.number().int().nonnegative(),
  timestamp: z.iso.datetime(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
