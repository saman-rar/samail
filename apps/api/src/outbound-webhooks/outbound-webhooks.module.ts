import { Module } from '@nestjs/common';
import { Queue } from 'bullmq';

import { AuditModule } from '../audit/audit.module';
import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { ProjectsModule } from '../projects/projects.module';
import {
  WebhookDispatcher,
  WEBHOOK_QUEUE,
  WEBHOOK_QUEUE_CONNECTION,
  webhookQueuePrefix,
} from './webhook-dispatcher.service';
import { WebhookEndpointsController } from './webhook-endpoints.controller';
import { WebhookEndpointsService } from './webhook-endpoints.service';
import { createWebhookQueueConnection } from './webhook-queue';

@Module({
  imports: [ProjectsModule, AuditModule],
  controllers: [WebhookEndpointsController],
  providers: [
    WebhookEndpointsService,
    WebhookDispatcher,
    {
      provide: WEBHOOK_QUEUE_CONNECTION,
      inject: [APP_CONFIG],
      useFactory: createWebhookQueueConnection,
    },
    {
      provide: WEBHOOK_QUEUE,
      inject: [WEBHOOK_QUEUE_CONNECTION, APP_CONFIG],
      useFactory: (
        connection: ReturnType<typeof createWebhookQueueConnection>,
        config: AppConfig,
      ) => new Queue('webhook', { connection, prefix: webhookQueuePrefix(config) }),
    },
  ],
  exports: [WebhookDispatcher, WebhookEndpointsService],
})
export class OutboundWebhooksModule {}
