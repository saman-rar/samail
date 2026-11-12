import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { WebhookDelivery, WebhookEndpoint, WebhookTestResult } from '@samail/contracts';

import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import {
  CreateWebhookDto,
  DeliveryQueryDto,
  UpdateWebhookDto,
  WebhookProjectQueryDto,
} from './webhook-endpoints.dto';
import { WebhookEndpointsService } from './webhook-endpoints.service';

@ApiTags('webhooks')
@Controller('webhooks/endpoints')
export class WebhookEndpointsController {
  constructor(private readonly endpoints: WebhookEndpointsService) {}

  @Get()
  @ApiOperation({ summary: 'Webhook endpoints of a project' })
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: WebhookProjectQueryDto,
  ): Promise<WebhookEndpoint[]> {
    return this.endpoints.list(actor, query.projectId);
  }

  @Post()
  @ApiOperation({ summary: 'Register an endpoint; the signing secret is returned once' })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: CreateWebhookDto,
  ): Promise<WebhookEndpoint> {
    return this.endpoints.create(actor, body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update url, description, events or the enabled flag' })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: UpdateWebhookDto,
  ): Promise<WebhookEndpoint> {
    return this.endpoints.update(actor, id, body);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete an endpoint and its delivery history' })
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string): Promise<{ ok: true }> {
    return this.endpoints.remove(actor, id);
  }

  @Post(':id/rotate-secret')
  @ApiOperation({ summary: 'Issue a new signing secret; the old one stops working' })
  rotate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<{ secret: string }> {
    return this.endpoints.rotateSecret(actor, id);
  }

  @Post(':id/test')
  @ApiOperation({ summary: 'Send a signed test delivery and report the result' })
  test(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<WebhookTestResult> {
    return this.endpoints.test(actor, id);
  }

  @Get(':id/deliveries')
  @ApiOperation({ summary: 'Recent deliveries with status, attempts and errors' })
  deliveries(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: DeliveryQueryDto,
  ): Promise<WebhookDelivery[]> {
    return this.endpoints.deliveries(actor, id, query.limit ?? 25);
  }
}
