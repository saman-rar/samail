import { SendNotificationRequestSchema } from '@samail/contracts';
import { createZodDto } from 'nestjs-zod';

export class SendNotificationDto extends createZodDto(SendNotificationRequestSchema) {}
