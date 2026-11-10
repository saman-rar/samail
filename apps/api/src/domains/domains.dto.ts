import { CreateDomainRequestSchema } from '@mailstack/contracts';
import { createZodDto } from 'nestjs-zod';

export class CreateDomainDto extends createZodDto(CreateDomainRequestSchema) {}
