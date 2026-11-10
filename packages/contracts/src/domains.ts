import { z } from 'zod';

export const DnsRecordTypeSchema = z.enum(['MX', 'SPF', 'DKIM', 'DMARC', 'PTR']);
export type DnsRecordType = z.infer<typeof DnsRecordTypeSchema>;

export const DnsRecordStatusSchema = z.enum(['PENDING', 'PASS', 'FAIL']);
export type DnsRecordStatus = z.infer<typeof DnsRecordStatusSchema>;

export const DnsRecordSchema = z.object({
  id: z.string(),
  type: DnsRecordTypeSchema,
  name: z.string(),
  expectedValue: z.string(),
  status: DnsRecordStatusSchema,
  actualValue: z.string().nullable(),
  lastCheckedAt: z.iso.datetime().nullable(),
});
export type DnsRecord = z.infer<typeof DnsRecordSchema>;

export const DomainStatusSchema = z.enum(['PENDING', 'VERIFIED', 'FAILED']);
export type DomainStatus = z.infer<typeof DomainStatusSchema>;

export const DomainSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  status: DomainStatusSchema,
  dkimSelector: z.string(),
  serviceAccountEmail: z.string().nullable(),
  lastVerifiedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  records: z.array(DnsRecordSchema),
  mailboxCount: z.number().int().nonnegative().optional(),
});
export type Domain = z.infer<typeof DomainSchema>;

export const CreateDomainRequestSchema = z.object({
  projectId: z.string().min(1),
  name: z
    .string()
    .trim()
    .toLowerCase()
    .min(4)
    .max(253)
    .regex(
      /^(?=.{4,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/,
      'must be a fully qualified domain name such as example.com',
    ),
});
export type CreateDomainRequest = z.infer<typeof CreateDomainRequestSchema>;

export const VerifyDomainResponseSchema = z.object({
  status: DomainStatusSchema,
  records: z.array(DnsRecordSchema),
  verifiedAt: z.iso.datetime().nullable(),
});
export type VerifyDomainResponse = z.infer<typeof VerifyDomainResponseSchema>;
