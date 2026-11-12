import { CreateApiKeyRequestSchema } from '@samail/contracts';
import { createZodDto } from 'nestjs-zod';

export class CreateApiKeyDto extends createZodDto(CreateApiKeyRequestSchema) {}
