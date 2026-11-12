import { CreateDomainRequestSchema } from '@samail/contracts';
import { createZodDto } from 'nestjs-zod';

export class CreateDomainDto extends createZodDto(CreateDomainRequestSchema) {}
