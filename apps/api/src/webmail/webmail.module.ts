import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ProjectsModule } from '../projects/projects.module';
import { JmapSessionService } from './jmap-session.service';
import { MailPushModule } from './mail-push.module';
import { MailSessionController } from './mail-session.controller';
import { MailAuthGuard } from './mail-principal';
import { WebmailController } from './webmail.controller';
import { WebmailService } from './webmail.service';

@Module({
  imports: [ProjectsModule, AuthModule, MailPushModule],
  controllers: [MailSessionController, WebmailController],
  providers: [WebmailService, JmapSessionService, MailAuthGuard],
  exports: [WebmailService, JmapSessionService, MailAuthGuard],
})
export class WebmailModule {}
