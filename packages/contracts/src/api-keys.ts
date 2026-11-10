import { z } from 'zod';

export const ApiKeyScopeSchema = z.enum([
  'mail:send',
  'otp:send',
  'otp:verify',
  'notifications:send',
  'inbox:read',
  'inbox:write',
  'webhooks:manage',
]);
export type ApiKeyScope = z.infer<typeof ApiKeyScopeSchema>;

export const ApiKeySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  /** Safe identifier shown in the UI (first characters of the key). */
  prefix: z.string(),
  scopes: z.array(ApiKeyScopeSchema),
  lastUsedAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type ApiKey = z.infer<typeof ApiKeySchema>;

export const CreateApiKeyRequestSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().trim().min(2).max(60),
  scopes: z.array(ApiKeyScopeSchema).min(1),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});
export type CreateApiKeyRequest = z.infer<typeof CreateApiKeyRequestSchema>;

/** Returned exactly once, right after creation. */
export const CreatedApiKeySchema = ApiKeySchema.extend({ key: z.string() });
export type CreatedApiKey = z.infer<typeof CreatedApiKeySchema>;
