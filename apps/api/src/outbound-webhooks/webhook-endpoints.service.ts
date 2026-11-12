import { randomBytes } from 'node:crypto';

import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreateWebhookEndpointRequest,
  UpdateWebhookEndpointRequest,
  WebhookDelivery,
  WebhookEndpoint,
  WebhookTestResult,
} from '@samail/contracts';
import type {
  WebhookDelivery as DeliveryRow,
  WebhookEndpoint as EndpointRow,
} from '@prisma/client';

import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { EncryptionService } from '../common/security/encryption.service';
import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { ProjectsService } from '../projects/projects.service';
import { PrismaService } from '../prisma/prisma.service';
import { WebhookDispatcher } from './webhook-dispatcher.service';
import { validateWebhookUrl, WebhookUrlBlockedError } from './webhook-url-guard';

@Injectable()
export class WebhookEndpointsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly encryption: EncryptionService,
    private readonly dispatcher: WebhookDispatcher,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async list(actor: AuthenticatedUser, projectId: string): Promise<WebhookEndpoint[]> {
    await this.projects.assertRole(actor, projectId, ['OWNER', 'ADMIN', 'MEMBER']);

    const endpoints = await this.prisma.webhookEndpoint.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
    });

    return endpoints.map(toContractEndpoint);
  }

  async create(
    actor: AuthenticatedUser,
    input: CreateWebhookEndpointRequest,
  ): Promise<WebhookEndpoint> {
    await this.projects.assertRole(actor, input.projectId, ['OWNER', 'ADMIN']);
    await this.assertDestination(input.url);

    const secret = randomBytes(32).toString('hex');

    const endpoint = await this.prisma.webhookEndpoint.create({
      data: {
        projectId: input.projectId,
        url: input.url,
        description: input.description ?? null,
        events: input.events,
        secret: this.encryption.encrypt(secret),
      },
    });

    await this.audit.record({
      actor,
      action: 'webhook.create',
      targetType: 'webhook',
      targetId: endpoint.id,
      projectId: endpoint.projectId,
      metadata: { url: endpoint.url, events: endpoint.events },
    });

    // `secret` is returned exactly once, here.
    return { ...toContractEndpoint(endpoint), secret };
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    input: UpdateWebhookEndpointRequest,
  ): Promise<WebhookEndpoint> {
    const existing = await this.find(id);
    await this.projects.assertRole(actor, existing.projectId, ['OWNER', 'ADMIN']);
    if (input.url !== undefined) {
      await this.assertDestination(input.url);
    }

    const endpoint = await this.prisma.webhookEndpoint.update({
      where: { id },
      data: {
        ...(input.url === undefined ? {} : { url: input.url }),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.events === undefined ? {} : { events: input.events }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
      },
    });

    await this.audit.record({
      actor,
      action: 'webhook.update',
      targetType: 'webhook',
      targetId: id,
      projectId: endpoint.projectId,
      metadata: { isActive: endpoint.isActive },
    });

    return toContractEndpoint(endpoint);
  }

  async remove(actor: AuthenticatedUser, id: string): Promise<{ ok: true }> {
    const existing = await this.find(id);
    await this.projects.assertRole(actor, existing.projectId, ['OWNER', 'ADMIN']);

    await this.prisma.webhookEndpoint.delete({ where: { id } });
    await this.audit.record({
      actor,
      action: 'webhook.delete',
      targetType: 'webhook',
      targetId: id,
      projectId: existing.projectId,
    });

    return { ok: true };
  }

  async rotateSecret(actor: AuthenticatedUser, id: string): Promise<{ secret: string }> {
    const existing = await this.find(id);
    await this.projects.assertRole(actor, existing.projectId, ['OWNER', 'ADMIN']);

    const secret = randomBytes(32).toString('hex');
    await this.prisma.webhookEndpoint.update({
      where: { id },
      data: { secret: this.encryption.encrypt(secret) },
    });

    await this.audit.record({
      actor,
      action: 'webhook.rotate-secret',
      targetType: 'webhook',
      targetId: id,
      projectId: existing.projectId,
    });

    return { secret };
  }

  async test(actor: AuthenticatedUser, id: string): Promise<WebhookTestResult> {
    const endpoint = await this.find(id);
    await this.projects.assertRole(actor, endpoint.projectId, ['OWNER', 'ADMIN']);

    const result = await this.dispatcher.sendTest(endpoint);

    await this.audit.record({
      actor,
      action: 'webhook.test',
      targetType: 'webhook',
      targetId: id,
      projectId: endpoint.projectId,
      metadata: { ok: result.ok, status: result.status },
    });

    return result;
  }

  async deliveries(actor: AuthenticatedUser, id: string, limit = 25): Promise<WebhookDelivery[]> {
    const endpoint = await this.find(id);
    await this.projects.assertRole(actor, endpoint.projectId, ['OWNER', 'ADMIN', 'MEMBER']);

    const rows = await this.prisma.webhookDelivery.findMany({
      where: { endpointId: id },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 100),
    });

    return rows.map(toContractDelivery);
  }

  private async find(id: string): Promise<EndpointRow> {
    const endpoint = await this.prisma.webhookEndpoint.findUnique({ where: { id } });
    if (!endpoint) throw new NotFoundException('Webhook endpoint not found');
    return endpoint;
  }

  /**
   * Gate A: rejects destinations that could reach the host's own network.
   * The dispatcher re-validates at delivery time because DNS may change.
   */
  private async assertDestination(url: string): Promise<void> {
    try {
      await validateWebhookUrl(url, {
        // Local receivers exist only for the test suite and explicit non-prod setups.
        allowPrivateTargets:
          this.config.nodeEnv === 'test' ||
          (!this.config.isProduction && this.config.webhooks.allowPrivateTargets),
      });
    } catch (error) {
      if (error instanceof WebhookUrlBlockedError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  /** Used by the test endpoint and by diagnostics. */
  async findForDelivery(endpointId: string): Promise<EndpointRow> {
    const endpoint = await this.prisma.webhookEndpoint.findUnique({ where: { id: endpointId } });
    if (!endpoint) throw new BadGatewayException(`Webhook endpoint ${endpointId} no longer exists`);
    return endpoint;
  }
}

export function toContractEndpoint(endpoint: EndpointRow): WebhookEndpoint {
  return {
    id: endpoint.id,
    projectId: endpoint.projectId,
    url: endpoint.url,
    description: endpoint.description,
    events: endpoint.events,
    isActive: endpoint.isActive,
    createdAt: endpoint.createdAt.toISOString(),
    updatedAt: endpoint.updatedAt.toISOString(),
  };
}

export function toContractDelivery(delivery: DeliveryRow): WebhookDelivery {
  return {
    id: delivery.id,
    event: delivery.event,
    status: delivery.status as WebhookDelivery['status'],
    attempts: delivery.attempts,
    responseStatus: delivery.responseStatus,
    error: delivery.error,
    createdAt: delivery.createdAt.toISOString(),
    deliveredAt: delivery.deliveredAt ? delivery.deliveredAt.toISOString() : null,
    nextAttemptAt: delivery.nextAttemptAt ? delivery.nextAttemptAt.toISOString() : null,
  };
}
