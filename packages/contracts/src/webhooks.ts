import { z } from 'zod';

/** Events an endpoint can subscribe to; `*` receives everything. */
export const WEBHOOK_EVENT_NAMES = [
  'message.queued',
  'message.sent',
  'message.delivered',
  'message.bounced',
  'message.failed',
  'webhook.test',
] as const;

export const WebhookEventNameSchema = z.enum([...WEBHOOK_EVENT_NAMES, '*']);
export type WebhookEventName = z.infer<typeof WebhookEventNameSchema>;

export const WebhookEndpointSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  url: z.url(),
  description: z.string().nullable(),
  events: z.array(z.string()),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** Present only in the creation response: the signing secret is shown once. */
  secret: z.string().optional(),
});
export type WebhookEndpoint = z.infer<typeof WebhookEndpointSchema>;

export const CreateWebhookEndpointRequestSchema = z.object({
  projectId: z.string().min(1),
  url: z.url().max(2_000),
  description: z.string().max(200).optional(),
  events: z.array(WebhookEventNameSchema).min(1).max(20),
});
export type CreateWebhookEndpointRequest = z.infer<typeof CreateWebhookEndpointRequestSchema>;

export const UpdateWebhookEndpointRequestSchema = z.object({
  url: z.url().max(2_000).optional(),
  description: z.string().max(200).nullable().optional(),
  events: z.array(WebhookEventNameSchema).min(1).max(20).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateWebhookEndpointRequest = z.infer<typeof UpdateWebhookEndpointRequestSchema>;

export const WebhookDeliverySchema = z.object({
  id: z.string(),
  event: z.string(),
  status: z.enum(['PENDING', 'DELIVERED', 'FAILED']),
  attempts: z.number().int().nonnegative(),
  responseStatus: z.number().int().nullable(),
  error: z.string().nullable(),
  createdAt: z.iso.datetime(),
  deliveredAt: z.iso.datetime().nullable(),
  nextAttemptAt: z.iso.datetime().nullable(),
});
export type WebhookDelivery = z.infer<typeof WebhookDeliverySchema>;

export const WebhookTestResultSchema = z.object({
  ok: z.boolean(),
  status: z.number().int().nullable(),
  error: z.string().nullable(),
  deliveryId: z.string(),
});
export type WebhookTestResult = z.infer<typeof WebhookTestResultSchema>;

export const AuditEventSchema = z.object({
  id: z.string(),
  actorEmail: z.string().nullable(),
  action: z.string(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  projectId: z.string().nullable(),
  ip: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

export const MessageCountsSchema = z.object({
  queued: z.number().int().nonnegative(),
  sent: z.number().int().nonnegative(),
  delivered: z.number().int().nonnegative(),
  bounced: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
});

export const StatsPointSchema = MessageCountsSchema.extend({
  /** UTC hour bucket, ISO 8601 (hour precision). */
  hour: z.iso.datetime(),
});

export const StatsOverviewSchema = z.object({
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  totals: MessageCountsSchema.extend({ inbound: z.number().int().nonnegative() }),
  series: z.array(StatsPointSchema),
});
export type StatsOverview = z.infer<typeof StatsOverviewSchema>;

export const UpdateProfileRequestSchema = z.object({
  name: z.string().min(1).max(120),
});
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;
