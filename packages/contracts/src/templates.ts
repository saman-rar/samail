import { z } from 'zod';

export const TemplateNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(64)
  .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, 'use lower-case letters, digits, dashes or underscores');

export const TemplateSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  subject: z.string(),
  html: z.string(),
  text: z.string().nullable(),
  variables: z.array(z.string()),
  isBuiltIn: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Template = z.infer<typeof TemplateSchema>;

export const CreateTemplateRequestSchema = z.object({
  projectId: z.string().min(1),
  name: TemplateNameSchema,
  subject: z.string().min(1).max(300),
  html: z.string().min(1).max(200_000),
  text: z.string().max(100_000).optional(),
  variables: z.array(z.string().min(1).max(64)).max(50).optional(),
});
export type CreateTemplateRequest = z.infer<typeof CreateTemplateRequestSchema>;

export const UpdateTemplateRequestSchema = z.object({
  subject: z.string().min(1).max(300).optional(),
  html: z.string().min(1).max(200_000).optional(),
  text: z.string().max(100_000).nullable().optional(),
  variables: z.array(z.string().min(1).max(64)).max(50).optional(),
});
export type UpdateTemplateRequest = z.infer<typeof UpdateTemplateRequestSchema>;

export const PreviewTemplateRequestSchema = z.object({
  data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});
export type PreviewTemplateRequest = z.infer<typeof PreviewTemplateRequestSchema>;

export const PreviewTemplateResponseSchema = z.object({
  subject: z.string(),
  html: z.string(),
  text: z.string().nullable(),
  missingVariables: z.array(z.string()),
});
export type PreviewTemplateResponse = z.infer<typeof PreviewTemplateResponseSchema>;
