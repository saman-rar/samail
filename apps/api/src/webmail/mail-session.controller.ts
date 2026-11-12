import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { Public } from '../common/decorators/public.decorator';
import { RateLimit } from '../common/decorators/rate-limit.decorator';
import { RateLimitGuard } from '../common/guards/rate-limit.guard';
import { MailSessionDto } from './webmail.dto';
import { WebmailService } from './webmail.service';
import type { MailSession } from './webmail.service';

/**
 * Mailbox login. Deliberately separate from `WebmailController` because it is the
 * only webmail route that runs without a token — it mints one.
 */
@ApiTags('webmail')
@Public()
@Controller('mail')
export class MailSessionController {
  constructor(private readonly webmail: WebmailService) {}

  @Post('session')
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'mail:session', limit: 10, windowSeconds: 60 })
  @ApiOperation({ summary: 'Exchange mailbox credentials for a mail token' })
  create(@Body() body: MailSessionDto): Promise<MailSession> {
    return this.webmail.createSession(body.email, body.password);
  }
}
