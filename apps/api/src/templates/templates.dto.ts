import { CreateTemplateRequestSchema, UpdateTemplateRequestSchema } from '@samail/contracts';
import { createZodDto } from 'nestjs-zod';

export class CreateTemplateDto extends createZodDto(CreateTemplateRequestSchema) {}
export class UpdateTemplateDto extends createZodDto(UpdateTemplateRequestSchema) {}
