import { z } from 'zod';

export const ProjectRoleSchema = z.enum(['OWNER', 'ADMIN', 'MEMBER']);
export type ProjectRole = z.infer<typeof ProjectRoleSchema>;

const SlugSchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'use lower-case letters, numbers and dashes');

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** Role of the requesting user inside this project. */
  role: ProjectRoleSchema.optional(),
  memberCount: z.number().int().nonnegative().optional(),
  domainCount: z.number().int().nonnegative().optional(),
  mailboxCount: z.number().int().nonnegative().optional(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const CreateProjectRequestSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: SlugSchema.optional(),
});
export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;

export const UpdateProjectRequestSchema = z.object({
  name: z.string().trim().min(2).max(80),
});
export type UpdateProjectRequest = z.infer<typeof UpdateProjectRequestSchema>;

export const ProjectMemberSchema = z.object({
  id: z.string(),
  userId: z.string(),
  email: z.email(),
  name: z.string().nullable(),
  role: ProjectRoleSchema,
  createdAt: z.iso.datetime(),
});
export type ProjectMember = z.infer<typeof ProjectMemberSchema>;

export const AddProjectMemberRequestSchema = z.object({
  email: z.email(),
  role: ProjectRoleSchema.default('MEMBER'),
});
export type AddProjectMemberRequest = z.infer<typeof AddProjectMemberRequestSchema>;

export const UpdateProjectMemberRequestSchema = z.object({
  role: ProjectRoleSchema,
});
export type UpdateProjectMemberRequest = z.infer<typeof UpdateProjectMemberRequestSchema>;
