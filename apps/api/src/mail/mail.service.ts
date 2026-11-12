import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type {
  Message as ContractMessage,
  MessageDetail,
  MessageStatus,
  SendMailRequest,
  SendMailResponse,
} from '@samail/contracts';
import type { Domain, Message, MessageEvent, Prisma, Template } from '@prisma/client';

import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { EncryptionService } from '../common/security/encryption.service';
import { WebhookDispatcher } from '../outbound-webhooks/webhook-dispatcher.service';
import type { WebhookEvent } from '../outbound-webhooks/webhook-events';
import { ProjectsService } from '../projects/projects.service';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_VARIABLES } from '../templates/builtin-templates';
import { renderTemplateParts } from '../templates/template-renderer';
import { TemplatesService } from '../templates/templates.service';
import { MailQueue } from './mail.queue';
import { MailTransportService } from './mail-transport.service';

export interface MailActor {
  projectId: string;
  apiKeyId?: string;
}

export interface MessageFilters {
  projectId: string;
  status?: MessageStatus;
  /** Restricts to messages whose `to` list contains this address. */
  recipient?: string;
  /** createdAt >= from */
  from?: Date;
  /** createdAt <= to */
  to?: Date;
  limit?: number;
}

type MessageWithEvents = Message & { events?: MessageEvent[]; template?: Template | null };

/** Status transitions that external subscribers care about. */
const STATUS_WEBHOOK_EVENTS: Partial<Record<MessageStatus, WebhookEvent>> = {
  SENT: 'message.sent',
  DELIVERED: 'message.delivered',
  BOUNCED: 'message.bounced',
  FAILED: 'message.failed',
};

@Injectable()
export class MailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly templates: TemplatesService,
    private readonly transport: MailTransportService,
    private readonly encryption: EncryptionService,
    private readonly queue: MailQueue,
    private readonly webhooks: WebhookDispatcher,
  ) {}

  async send(actor: MailActor, input: SendMailRequest): Promise<SendMailResponse> {
    const to = typeof input.to === 'string' ? [input.to] : input.to;

    const domain = await this.resolveSenderDomain(actor.projectId, input.from);
    if (!domain.serviceAccountEmail || !domain.serviceAccountPassword) {
      throw new BadRequestException(
        `Domain ${domain.name} has no sending account; re-create the domain`,
      );
    }

    let subject = input.subject ?? '';
    let html = input.html ?? null;
    let text = input.text ?? null;
    let templateId: string | null = null;
    let templateName: string | null = null;

    if (input.template) {
      const template = await this.templates.resolveForSend(actor.projectId, input.template);
      const rendered = renderTemplateParts({
        subject: template.subject,
        html: template.html,
        text: template.text,
        variables: { ...DEFAULT_VARIABLES, ...(input.variables ?? {}) },
      });

      subject = input.subject ?? rendered.subject;
      html = rendered.html;
      text = rendered.text ?? text;
      templateId = template.id;
      templateName = template.name;
    }

    if (!subject) {
      throw new BadRequestException('A subject is required');
    }

    const messageId = this.transport.newMessageId(domain.name);

    const message = await this.prisma.message.create({
      data: {
        projectId: actor.projectId,
        apiKeyId: actor.apiKeyId ?? null,
        templateId,
        fromAddress: input.from ?? domain.serviceAccountEmail,
        fromName: input.fromName ?? null,
        to,
        cc: input.cc ?? [],
        bcc: input.bcc ?? [],
        subject,
        html,
        text,
        status: 'QUEUED',
        messageId,
        metadata: (input.metadata as Prisma.InputJsonValue | undefined) ?? undefined,
      },
    });

    await this.prisma.messageEvent.create({
      data: {
        messageId: message.id,
        type: 'queued',
        detail: `template=${templateName ?? 'inline'}`,
      },
    });

    await this.queue.enqueue(message.id);
    await this.webhooks.dispatch(actor.projectId, 'message.queued', {
      messageId: message.id,
      messageIdHeader: messageId,
      from: message.fromAddress,
      to,
      subject,
    });

    return { id: message.id, status: 'QUEUED', messageId };
  }

  async list(actor: AuthenticatedUser, filters: MessageFilters): Promise<ContractMessage[]> {
    await this.projects.assertRole(actor, filters.projectId, ['OWNER', 'ADMIN', 'MEMBER']);

    const where: Prisma.MessageWhereInput = {
      projectId: filters.projectId,
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.recipient ? { to: { has: filters.recipient } } : {}),
      ...(filters.from || filters.to
        ? {
            createdAt: {
              ...(filters.from ? { gte: filters.from } : {}),
              ...(filters.to ? { lte: filters.to } : {}),
            },
          }
        : {}),
    };

    const messages = await this.prisma.message.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: Math.min(filters.limit ?? 50, 200),
      include: { template: true },
    });

    return messages.map(toContractMessage);
  }

  async get(actor: AuthenticatedUser, messageId: string): Promise<MessageDetail> {
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      include: { events: { orderBy: { createdAt: 'asc' } }, template: true },
    });
    if (!message) {
      throw new NotFoundException('Message not found');
    }
    await this.projects.assertRole(actor, message.projectId, ['OWNER', 'ADMIN', 'MEMBER']);

    return {
      ...toContractMessage(message),
      html: message.html,
      text: message.text,
      events: message.events.map(toContractEvent),
    };
  }

  /** Appends an event and moves the message through its status machine. */
  async recordEvent(input: {
    messageId: string;
    type: string;
    status?: MessageStatus;
    detail?: string | null;
    payload?: unknown;
  }): Promise<void> {
    await this.prisma.messageEvent.create({
      data: {
        messageId: input.messageId,
        type: input.type,
        detail: input.detail ?? null,
        payload:
          input.payload === undefined
            ? undefined
            : (JSON.parse(JSON.stringify(input.payload)) as Prisma.InputJsonValue),
      },
    });

    if (!input.status) return;

    await this.prisma.message.update({
      where: { id: input.messageId },
      data: {
        status: input.status,
        ...(input.status === 'DELIVERED' ? { deliveredAt: new Date() } : {}),
        ...(input.status === 'SENT' ? { sentAt: new Date() } : {}),
        ...(input.status === 'FAILED' || input.status === 'BOUNCED'
          ? { error: input.detail ?? null }
          : {}),
      },
    });

    await this.dispatchStatus(input.messageId, input.status, input.detail ?? null);
  }

  /** Mirrors a status transition onto the project's outbound webhooks. */
  private async dispatchStatus(
    messageId: string,
    status: MessageStatus,
    detail: string | null,
  ): Promise<void> {
    const event = STATUS_WEBHOOK_EVENTS[status];
    if (!event) return;

    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: {
        id: true,
        projectId: true,
        fromAddress: true,
        to: true,
        subject: true,
        messageId: true,
        status: true,
      },
    });
    if (!message) return;

    await this.webhooks.dispatch(message.projectId, event, {
      messageId: message.id,
      messageIdHeader: message.messageId,
      from: message.fromAddress,
      to: message.to,
      subject: message.subject,
      status: message.status,
      detail,
    });
  }

  async findByMessageId(messageId: string): Promise<Message | null> {
    const normalized = messageId.replace(/^<|>$/g, '');
    return this.prisma.message.findFirst({
      where: { OR: [{ messageId: `<${normalized}>` }, { messageId: normalized }] },
    });
  }

  private async resolveSenderDomain(projectId: string, from?: string): Promise<Domain> {
    const domains = await this.prisma.domain.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
    });

    if (domains.length === 0) {
      throw new BadRequestException('Add a domain to this project before sending email');
    }

    if (from) {
      const address = from.toLowerCase();
      const domain = domains.find((candidate) => address.endsWith(`@${candidate.name}`));
      if (!domain) {
        throw new BadRequestException(`Sender domain is not registered in this project: ${from}`);
      }
      return domain;
    }

    const domain = domains.find((candidate) => candidate.serviceAccountEmail);
    if (!domain) {
      throw new BadRequestException('No domain with a sending account in this project');
    }
    return domain;
  }
}

export function toContractMessage(message: MessageWithEvents): ContractMessage {
  return {
    id: message.id,
    projectId: message.projectId,
    from: message.fromAddress,
    fromName: message.fromName,
    to: message.to,
    cc: message.cc,
    bcc: message.bcc,
    subject: message.subject,
    status: message.status,
    messageId: message.messageId,
    template: message.template?.name ?? null,
    error: message.error,
    createdAt: message.createdAt.toISOString(),
    sentAt: message.sentAt ? message.sentAt.toISOString() : null,
    deliveredAt: message.deliveredAt ? message.deliveredAt.toISOString() : null,
  };
}

function toContractEvent(event: MessageEvent) {
  return {
    id: event.id,
    type: event.type,
    detail: event.detail,
    createdAt: event.createdAt.toISOString(),
  };
}
