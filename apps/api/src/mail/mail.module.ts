import { Module } from '@nestjs/common';
import { Queue } from 'bullmq';

import { ApiKeysModule } from '../api-keys/api-keys.module';
import { APP_CONFIG } from '../config/config.constants';
import { ProjectsModule } from '../projects/projects.module';
import { TemplatesModule } from '../templates/templates.module';
import { MailController } from './mail.controller';
import { MailProcessor } from './mail.processor';
import { MAIL_QUEUE, MAIL_QUEUE_CONNECTION, MailQueue, createQueueConnection } from './mail.queue';
import { MailService } from './mail.service';
import { MailTransportService } from './mail-transport.service';

@Module({
  imports: [ProjectsModule, TemplatesModule, ApiKeysModule],
  controllers: [MailController],
  providers: [
    MailService,
    MailTransportService,
    MailProcessor,
    {
      provide: MAIL_QUEUE_CONNECTION,
      inject: [APP_CONFIG],
      useFactory: createQueueConnection,
    },
    {
      provide: MAIL_QUEUE,
      inject: [MAIL_QUEUE_CONNECTION],
      useFactory: (connection: ReturnType<typeof createQueueConnection>) =>
        new Queue(MAIL_QUEUE, { connection }),
    },
    MailQueue,
  ],
  exports: [MailService, MailQueue],
})
export class MailModule {}
