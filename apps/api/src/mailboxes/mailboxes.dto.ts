import {
  CreateMailboxRequestSchema,
  ResetMailboxPasswordRequestSchema,
  UpdateMailboxRequestSchema,
} from '@mailstack/contracts';
import { createZodDto } from 'nestjs-zod';

export class CreateMailboxDto extends createZodDto(CreateMailboxRequestSchema) {}
export class UpdateMailboxDto extends createZodDto(UpdateMailboxRequestSchema) {}
export class ResetMailboxPasswordDto extends createZodDto(ResetMailboxPasswordRequestSchema) {}
