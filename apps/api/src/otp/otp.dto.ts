import { SendOtpRequestSchema, VerifyOtpRequestSchema } from '@mailstack/contracts';
import { createZodDto } from 'nestjs-zod';

export class SendOtpDto extends createZodDto(SendOtpRequestSchema) {}
export class VerifyOtpDto extends createZodDto(VerifyOtpRequestSchema) {}
