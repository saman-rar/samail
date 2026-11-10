import { CreateApiKeyRequestSchema } from '@mailstack/contracts';
import { createZodDto } from 'nestjs-zod';

export class CreateApiKeyDto extends createZodDto(CreateApiKeyRequestSchema) {}
