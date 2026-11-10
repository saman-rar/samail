import { z } from 'zod';

export const MailboxSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  domainId: z.string(),
  email: z.email(),
  localPart: z.string(),
  displayName: z.string().nullable(),
  aliases: z.array(z.string()),
  quotaMb: z.number().int().positive(),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Mailbox = z.infer<typeof MailboxSchema>;

const LocalPartSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(64)
  .regex(
    /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/,
    'use letters, numbers, dots, dashes or underscores',
  );

const PasswordSchema = z.string().min(8, 'must be at least 8 characters').max(200);

export const CreateMailboxRequestSchema = z.object({
  projectId: z.string().min(1),
  domainId: z.string().min(1),
  localPart: LocalPartSchema,
  password: PasswordSchema,
  displayName: z.string().trim().max(120).optional(),
  quotaMb: z.number().int().min(1).max(102_400).default(1024),
  aliases: z.array(z.email()).max(20).optional(),
});
export type CreateMailboxRequest = z.infer<typeof CreateMailboxRequestSchema>;

export const UpdateMailboxRequestSchema = z.object({
  displayName: z.string().trim().max(120).nullable().optional(),
  quotaMb: z.number().int().min(1).max(102_400).optional(),
  isActive: z.boolean().optional(),
  aliases: z.array(z.email()).max(20).optional(),
});
export type UpdateMailboxRequest = z.infer<typeof UpdateMailboxRequestSchema>;

export const ResetMailboxPasswordRequestSchema = z.object({
  password: PasswordSchema,
});
export type ResetMailboxPasswordRequest = z.infer<typeof ResetMailboxPasswordRequestSchema>;
