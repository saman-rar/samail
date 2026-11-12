import { z } from 'zod';

export const FolderSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** inbox | sent | drafts | trash | junk | archive | null */
  role: z.string().nullable(),
  parentId: z.string().nullable(),
  sortOrder: z.number().int(),
  totalEmails: z.number().int().nonnegative(),
  unreadEmails: z.number().int().nonnegative(),
});
export type Folder = z.infer<typeof FolderSchema>;

export const EmailAddressSchema = z.object({
  name: z.string().nullable(),
  email: z.string(),
});
export type EmailAddress = z.infer<typeof EmailAddressSchema>;

export const EmailSummarySchema = z.object({
  id: z.string(),
  threadId: z.string(),
  mailboxIds: z.array(z.string()),
  keywords: z.array(z.string()),
  from: z.array(EmailAddressSchema),
  to: z.array(EmailAddressSchema),
  subject: z.string(),
  receivedAt: z.iso.datetime(),
  preview: z.string(),
  size: z.number().int().nonnegative(),
  hasAttachment: z.boolean(),
});
export type EmailSummary = z.infer<typeof EmailSummarySchema>;

export const EmailListSchema = z.object({
  emails: z.array(EmailSummarySchema),
  total: z.number().int().nonnegative(),
  position: z.number().int().nonnegative(),
});
export type EmailList = z.infer<typeof EmailListSchema>;

export const EmailAttachmentSchema = z.object({
  blobId: z.string(),
  name: z.string().nullable(),
  type: z.string(),
  size: z.number().int().nonnegative(),
  disposition: z.string().nullable(),
});
export type EmailAttachment = z.infer<typeof EmailAttachmentSchema>;

export const EmailDetailSchema = EmailSummarySchema.extend({
  cc: z.array(EmailAddressSchema),
  bcc: z.array(EmailAddressSchema),
  replyTo: z.array(EmailAddressSchema),
  messageId: z.array(z.string()),
  textBody: z.string().nullable(),
  htmlBody: z.string().nullable(),
  attachments: z.array(EmailAttachmentSchema),
});
export type EmailDetail = z.infer<typeof EmailDetailSchema>;

export const UpdateEmailRequestSchema = z.object({
  seen: z.boolean().optional(),
  flagged: z.boolean().optional(),
  /** Move the message to this mailbox (its current mailboxes are replaced). */
  mailboxId: z.string().min(1).optional(),
});
export type UpdateEmailRequest = z.infer<typeof UpdateEmailRequestSchema>;

export const OutgoingAttachmentSchema = z.object({
  blobId: z.string().min(1),
  name: z.string().min(1),
  type: z.string().min(1),
});
export type OutgoingAttachment = z.infer<typeof OutgoingAttachmentSchema>;

export const SendEmailRequestSchema = z.object({
  mailboxId: z.string().min(1),
  to: z.array(z.email()).min(1).max(50),
  cc: z.array(z.email()).max(50).optional(),
  bcc: z.array(z.email()).max(50).optional(),
  subject: z.string().max(500).default(''),
  text: z.string().max(1_000_000).optional(),
  html: z.string().max(1_000_000).optional(),
  /** Message-ID of the message being replied to, without angle brackets. */
  inReplyTo: z.string().max(500).optional(),
  references: z.array(z.string().max(500)).max(50).optional(),
  attachments: z.array(OutgoingAttachmentSchema).max(20).optional(),
});
export type SendEmailRequest = z.infer<typeof SendEmailRequestSchema>;

export const SendEmailResponseSchema = z.object({
  emailId: z.string(),
  submissionId: z.string().nullable(),
  messageId: z.string(),
});
export type SendEmailResponse = z.infer<typeof SendEmailResponseSchema>;

export const UploadBlobResponseSchema = z.object({
  blobId: z.string(),
  type: z.string(),
  size: z.number().int().nonnegative(),
  name: z.string(),
});
export type UploadBlobResponse = z.infer<typeof UploadBlobResponseSchema>;

/** Server → browser push payloads on the `mail` namespace. */
export const MailPushEventSchema = z.object({
  type: z.enum(['stateChange', 'newMail', 'unread']),
  mailboxId: z.string(),
  accountId: z.string(),
  at: z.iso.datetime(),
});
export type MailPushEvent = z.infer<typeof MailPushEventSchema>;
