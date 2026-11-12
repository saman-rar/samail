import { SendEmailRequestSchema, UpdateEmailRequestSchema } from '@samail/contracts';
import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';

export const EmailQuerySchema = z.object({
  mailboxId: z.string().min(1),
  folderId: z.string().min(1).optional(),
  text: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  collapseThreads: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
});

export class EmailQueryDto extends createZodDto(EmailQuerySchema) {}
export class UpdateEmailDto extends createZodDto(UpdateEmailRequestSchema) {}
export class MailboxIdQueryDto extends createZodDto(z.object({ mailboxId: z.string().min(1) })) {}
export class SendEmailDto extends createZodDto(SendEmailRequestSchema) {}

export class MailSessionDto extends createZodDto(
  z.object({ email: z.email(), password: z.string().min(1).max(500) }),
) {}

export class AttachmentUploadQueryDto extends createZodDto(
  z.object({
    mailboxId: z.string().min(1),
    name: z.string().min(1).max(255),
    type: z.string().min(1).max(255).default('application/octet-stream'),
  }),
) {}

export class BlobQueryDto extends createZodDto(
  z.object({
    mailboxId: z.string().min(1),
    name: z.string().max(255).optional(),
    type: z.string().max(255).optional(),
  }),
) {}
