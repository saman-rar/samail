import { SendOtpRequestSchema, VerifyOtpRequestSchema } from '@samail/contracts';
import { createZodDto } from 'nestjs-zod';

export class SendOtpDto extends createZodDto(SendOtpRequestSchema) {}
export class VerifyOtpDto extends createZodDto(VerifyOtpRequestSchema) {}
