import { SendNotificationRequestSchema } from '@mailstack/contracts';
import { createZodDto } from 'nestjs-zod';

export class SendNotificationDto extends createZodDto(SendNotificationRequestSchema) {}
