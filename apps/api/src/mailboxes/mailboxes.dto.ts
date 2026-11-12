import {
  CreateMailboxRequestSchema,
  ResetMailboxPasswordRequestSchema,
  UpdateMailboxRequestSchema,
} from '@samail/contracts';
import { createZodDto } from 'nestjs-zod';

export class CreateMailboxDto extends createZodDto(CreateMailboxRequestSchema) {}
export class UpdateMailboxDto extends createZodDto(UpdateMailboxRequestSchema) {}
export class ResetMailboxPasswordDto extends createZodDto(ResetMailboxPasswordRequestSchema) {}
