import { MessageListQuerySchema, SendMailRequestSchema } from '@samail/contracts';
import { createZodDto } from 'nestjs-zod';

export class SendMailDto extends createZodDto(SendMailRequestSchema) {}
export class MessageListQueryDto extends createZodDto(MessageListQuerySchema) {}
