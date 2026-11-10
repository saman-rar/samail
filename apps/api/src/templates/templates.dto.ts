import { CreateTemplateRequestSchema, UpdateTemplateRequestSchema } from '@mailstack/contracts';
import { createZodDto } from 'nestjs-zod';

export class CreateTemplateDto extends createZodDto(CreateTemplateRequestSchema) {}
export class UpdateTemplateDto extends createZodDto(UpdateTemplateRequestSchema) {}
