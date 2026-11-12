import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { JmapSessionService } from './jmap-session.service';
import { MailPushGateway } from './mail-push.gateway';
import { MailPushService } from './mail-push.service';
import { MailboxSocketGuard } from './mailbox-socket.guard';

/**
 * Server → browser mail push over the `/mail` Socket.IO namespace.
 *
 * Imported by `WebmailModule`, which also owns `JmapSessionService`. It is
 * provided again below instead of importing `WebmailModule`: that would make
 * the two modules circular and need `forwardRef` on both sides. The service
 * keeps no state beyond the shared Redis cache, so a second instance behaves
 * exactly like the first.
 *
 * No side effects at import time: the gateway is plain decorator metadata and
 * the upstream connection is opened per subscriber, never on module load.
 */
@Module({
  imports: [AuthModule],
  providers: [MailPushGateway, MailPushService, MailboxSocketGuard, JmapSessionService],
  exports: [MailPushService],
})
export class MailPushModule {}
