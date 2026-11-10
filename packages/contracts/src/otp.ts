import { z } from 'zod';

export const SendOtpRequestSchema = z.object({
  to: z.email(),
  /** Number of digits, 4–8. Defaults to 6. */
  length: z.number().int().min(4).max(8).optional(),
  /** Time to live in seconds, 60–900. Defaults to 300. */
  ttlSeconds: z.number().int().min(60).max(900).optional(),
  /** Template name to use; defaults to the built-in "otp". */
  template: z.string().trim().min(2).max(64).optional(),
});
export type SendOtpRequest = z.infer<typeof SendOtpRequestSchema>;

/** The code itself is never echoed back by the API. */
export const SendOtpResponseSchema = z.object({
  messageId: z.string(),
  expiresAt: z.iso.datetime(),
});
export type SendOtpResponse = z.infer<typeof SendOtpResponseSchema>;

export const VerifyOtpRequestSchema = z.object({
  to: z.email(),
  code: z
    .string()
    .trim()
    .regex(/^\d{4,8}$/, 'must be 4 to 8 digits'),
});
export type VerifyOtpRequest = z.infer<typeof VerifyOtpRequestSchema>;

export const VerifyOtpResponseSchema = z.object({
  verified: z.boolean(),
});
export type VerifyOtpResponse = z.infer<typeof VerifyOtpResponseSchema>;
