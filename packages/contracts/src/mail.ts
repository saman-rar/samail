import { z } from 'zod';

export const MessageStatusSchema = z.enum([
  'QUEUED',
  'SENDING',
  'SENT',
  'DELIVERED',
  'DEFERRED',
  'BOUNCED',
  'FAILED',
]);
export type MessageStatus = z.infer<typeof MessageStatusSchema>;

export const MessageEventSchema = z.object({
  id: z.string(),
  type: z.string(),
  detail: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type MessageEvent = z.infer<typeof MessageEventSchema>;

export const MessageSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  from: z.string(),
  fromName: z.string().nullable(),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  bcc: z.array(z.string()),
  subject: z.string(),
  status: MessageStatusSchema,
  messageId: z.string().nullable(),
  template: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.iso.datetime(),
  sentAt: z.iso.datetime().nullable(),
  deliveredAt: z.iso.datetime().nullable(),
});
export type Message = z.infer<typeof MessageSchema>;

export const MessageDetailSchema = MessageSchema.extend({
  html: z.string().nullable(),
  text: z.string().nullable(),
  events: z.array(MessageEventSchema),
});
export type MessageDetail = z.infer<typeof MessageDetailSchema>;

/**
 * Query for the message log. `from`/`to` are the createdAt range (inclusive)
 * and `recipient` filters on a single address in the `to` list.
 */
export const MessageListQuerySchema = z
  .object({
    projectId: z.string().min(1),
    status: MessageStatusSchema.optional(),
    recipient: z.email().optional(),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  })
  .refine(
    (value) =>
      !value.from || !value.to || new Date(value.from).getTime() <= new Date(value.to).getTime(),
    { message: '`from` must be earlier than or equal to `to`', path: ['from'] },
  );
export type MessageListQuery = z.infer<typeof MessageListQuerySchema>;

const RecipientSchema = z.email();

export const SendMailRequestSchema = z
  .object({
    to: z.union([RecipientSchema, z.array(RecipientSchema).min(1).max(50)]),
    cc: z.array(RecipientSchema).max(50).optional(),
    bcc: z.array(RecipientSchema).max(50).optional(),
    from: RecipientSchema.optional(),
    fromName: z.string().trim().max(120).optional(),
    replyTo: RecipientSchema.optional(),
    subject: z.string().trim().min(1).max(300).optional(),
    template: z.string().trim().min(2).max(64).optional(),
    variables: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    html: z.string().min(1).max(200_000).optional(),
    text: z.string().max(100_000).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((value) => Boolean(value.template) || Boolean(value.subject), {
    message: 'subject is required when no template is used',
    path: ['subject'],
  })
  .refine((value) => Boolean(value.template) || Boolean(value.html) || Boolean(value.text), {
    message: 'provide a template, html or text body',
    path: ['html'],
  });
export type SendMailRequest = z.infer<typeof SendMailRequestSchema>;

export const SendMailResponseSchema = z.object({
  id: z.string(),
  status: MessageStatusSchema,
  messageId: z.string().nullable(),
});
export type SendMailResponse = z.infer<typeof SendMailResponseSchema>;
