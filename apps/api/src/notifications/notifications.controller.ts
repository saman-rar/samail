import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { SendNotificationRequest, SendNotificationResponse } from '@mailstack/contracts';

import { ApiKeyGuard } from '../api-keys/api-key.guard';
import { ApiKeyScopeGuard } from '../api-keys/api-key-scope.guard';
import { CurrentApiKey, RequireScopes, UseApiKeyAuth } from '../api-keys/api-key.decorators';
import type { AuthenticatedApiKey } from '../api-keys/api-key.decorators';
import { Public } from '../common/decorators/public.decorator';
import { SendNotificationDto } from './notifications.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Public()
  @UseApiKeyAuth()
  @UseGuards(ApiKeyGuard, ApiKeyScopeGuard)
  @RequireScopes('notifications:send')
  @Post('send')
  @ApiHeader({ name: 'x-api-key', required: true })
  @ApiOperation({ summary: 'Send one templated notification per recipient (max 100)' })
  send(
    @CurrentApiKey() apiKey: AuthenticatedApiKey,
    @Body() body: SendNotificationDto,
  ): Promise<SendNotificationResponse> {
    return this.notifications.send(apiKey.projectId, body as SendNotificationRequest);
  }
}
