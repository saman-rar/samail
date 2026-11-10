import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type {
  Message,
  MessageDetail,
  SendMailRequest,
  SendMailResponse,
} from '@mailstack/contracts';

import { ApiKeyGuard } from '../api-keys/api-key.guard';
import { ApiKeyScopeGuard } from '../api-keys/api-key-scope.guard';
import { CurrentApiKey, RequireScopes, UseApiKeyAuth } from '../api-keys/api-key.decorators';
import type { AuthenticatedApiKey } from '../api-keys/api-key.decorators';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { MessageListQueryDto, SendMailDto } from './mail.dto';
import { MailService } from './mail.service';

@ApiTags('mail')
@Controller()
export class MailController {
  constructor(private readonly mail: MailService) {}

  @Public()
  @UseApiKeyAuth()
  @UseGuards(ApiKeyGuard, ApiKeyScopeGuard)
  @RequireScopes('mail:send')
  @Post('mail/send')
  @ApiHeader({ name: 'x-api-key', required: true })
  @ApiOperation({ summary: 'Queue a transactional email for a project domain' })
  send(
    @CurrentApiKey() apiKey: AuthenticatedApiKey,
    @Body() body: SendMailDto,
  ): Promise<SendMailResponse> {
    return this.mail.send(
      { projectId: apiKey.projectId, apiKeyId: apiKey.id },
      body as SendMailRequest,
    );
  }

  @Get('messages')
  @ApiOperation({
    summary: 'Message log for a project',
    description:
      'Filters: status, recipient (single address in `to`), and an inclusive createdAt range via `from`/`to` (ISO 8601).',
  })
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: MessageListQueryDto,
  ): Promise<Message[]> {
    return this.mail.list(actor, {
      projectId: query.projectId,
      status: query.status,
      recipient: query.recipient,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      limit: query.limit,
    });
  }

  @Get('messages/:id')
  @ApiOperation({ summary: 'Message detail with its event timeline' })
  get(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string): Promise<MessageDetail> {
    return this.mail.get(actor, id);
  }
}
