import { z } from 'zod';

export const NotificationRecipientSchema = z.object({
  to: z.email(),
  /** Per-recipient overrides merged over the request-level variables. */
  variables: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});
export type NotificationRecipient = z.infer<typeof NotificationRecipientSchema>;

export const SendNotificationRequestSchema = z.object({
  template: z.string().trim().min(2).max(64),
  recipients: z.array(NotificationRecipientSchema).min(1).max(100),
  variables: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  subject: z.string().trim().min(1).max(300).optional(),
  from: z.email().optional(),
});
export type SendNotificationRequest = z.infer<typeof SendNotificationRequestSchema>;

export const SendNotificationResponseSchema = z.object({
  queued: z.number().int().nonnegative(),
  messageIds: z.array(z.string()),
});
export type SendNotificationResponse = z.infer<typeof SendNotificationResponseSchema>;
