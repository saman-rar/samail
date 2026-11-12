import {
  CreateWebhookEndpointRequestSchema,
  UpdateWebhookEndpointRequestSchema,
} from '@samail/contracts';
import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';

export class CreateWebhookDto extends createZodDto(CreateWebhookEndpointRequestSchema) {}
export class UpdateWebhookDto extends createZodDto(UpdateWebhookEndpointRequestSchema) {}
export class WebhookProjectQueryDto extends createZodDto(
  z.object({ projectId: z.string().min(1) }),
) {}
export class DeliveryQueryDto extends createZodDto(
  z.object({ limit: z.coerce.number().int().min(1).max(100).optional() }),
) {}
