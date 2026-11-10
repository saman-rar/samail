import { Module } from '@nestjs/common';

import { MailModule } from '../mail/mail.module';
import { StalwartEventsService } from './stalwart-events.service';
import { StalwartWebhookController } from './stalwart-webhook.controller';

@Module({
  imports: [MailModule],
  controllers: [StalwartWebhookController],
  providers: [StalwartEventsService],
})
export class WebhooksModule {}
