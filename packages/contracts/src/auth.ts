import { z } from 'zod';

export const UserRoleSchema = z.enum(['SUPERADMIN', 'ADMIN', 'MEMBER']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const UserSummarySchema = z.object({
  id: z.string(),
  email: z.email(),
  name: z.string().nullable(),
  role: UserRoleSchema,
  isActive: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type UserSummary = z.infer<typeof UserSummarySchema>;

export const SetupStatusResponseSchema = z.object({
  requiresSetup: z.boolean(),
  /** True when the server requires the installer's one-time setup token. */
  requiresSetupToken: z.boolean().default(false),
});
export type SetupStatusResponse = z.infer<typeof SetupStatusResponseSchema>;

export const SetupRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.email(),
  password: z.string().min(10, 'must be at least 10 characters').max(200),
  /**
   * One-time token printed by the installer (`infra/scripts/setup.sh`).
   * Required when the server sets SETUP_TOKEN (always in production).
   */
  setupToken: z.string().min(1).max(200).optional(),
});
export type SetupRequest = z.infer<typeof SetupRequestSchema>;

export const LoginRequestSchema = z.object({
  email: z.email(),
  password: z.string().min(1).max(200),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const AuthResponseSchema = z.object({
  accessToken: z.string(),
  expiresIn: z.number().int().positive(),
  user: UserSummarySchema,
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

export const CreateUserRequestSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: z.email(),
  password: z.string().min(10).max(200),
  role: UserRoleSchema.exclude(['SUPERADMIN']).default('MEMBER'),
});
export type CreateUserRequest = z.infer<typeof CreateUserRequestSchema>;

export const UpdateUserRequestSchema = z.object({
  name: z.string().trim().min(1).max(120).nullable().optional(),
  role: UserRoleSchema.optional(),
  isActive: z.boolean().optional(),
});
export type UpdateUserRequest = z.infer<typeof UpdateUserRequestSchema>;

export const ChangePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(10).max(200),
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;
