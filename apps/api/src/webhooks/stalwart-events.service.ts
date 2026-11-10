import { Injectable, Logger } from '@nestjs/common';
import type { MessageStatus } from '@mailstack/contracts';
import type { Message } from '@prisma/client';

import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';

export interface StalwartEvent {
  type: string;
  createdAt?: string;
  data: Record<string, unknown>;
}

const CORRELATION_WINDOW_MS = 15 * 60 * 1000;
const FINAL_STATUSES: MessageStatus[] = ['DELIVERED', 'BOUNCED', 'FAILED'];

/**
 * Maps Stalwart's event stream onto our message lifecycle.
 *
 * Stalwart does not include our `Message-ID` header in queue events, so the
 * correlation order is: explicit message id → MTA queue id → sender+recipient
 * within a short window. The queue id is persisted on first sight, which makes
 * later `delivery.*` events exact.
 */
@Injectable()
export class StalwartEventsService {
  private readonly logger = new Logger(StalwartEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  async process(events: StalwartEvent[]): Promise<number> {
    let processed = 0;

    for (const event of events) {
      try {
        if (await this.handleOne(event)) processed += 1;
      } catch (error) {
        this.logger.warn(
          `Could not process Stalwart event ${event.type}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return processed;
  }

  private async handleOne(event: StalwartEvent): Promise<boolean> {
    const message = await this.correlate(event.data);
    if (!message) return false;

    const queueId = asString(event.data.queueId);
    if (queueId && message.stalwartQueueId !== queueId) {
      await this.prisma.message.update({
        where: { id: message.id },
        data: { stalwartQueueId: queueId },
      });
    }

    const local = await this.isLocalDelivery(message);
    const status = this.resolveStatus(event.type, local);

    await this.mail.recordEvent({
      messageId: message.id,
      type: event.type,
      status: this.withoutDowngrade(message.status as MessageStatus, status),
      detail: describe(event),
      payload: event,
    });

    return true;
  }

  private async correlate(data: Record<string, unknown>): Promise<Message | null> {
    const explicitId = asString(data.messageId);
    if (explicitId) {
      const byMessageId = await this.mail.findByMessageId(explicitId);
      if (byMessageId) return byMessageId;
    }

    const queueId = asString(data.queueId);
    if (queueId) {
      const byQueue = await this.prisma.message.findFirst({
        where: { stalwartQueueId: queueId },
        orderBy: { createdAt: 'desc' },
      });
      if (byQueue) return byQueue;
    }

    const from = asString(data.from);
    const recipients = asStringArray(data.to);
    if (from && recipients.length > 0) {
      return this.prisma.message.findFirst({
        where: {
          fromAddress: from,
          to: { hasSome: recipients },
          createdAt: { gt: new Date(Date.now() - CORRELATION_WINDOW_MS) },
        },
        orderBy: { createdAt: 'desc' },
      });
    }

    return null;
  }

  /** True when every recipient belongs to a domain this server hosts. */
  private async isLocalDelivery(message: Message): Promise<boolean> {
    const domains = await this.prisma.domain.findMany({
      where: { projectId: message.projectId },
      select: { name: true },
    });
    if (domains.length === 0) return false;

    const local = new Set(domains.map((domain) => domain.name.toLowerCase()));
    return message.to.every((address) => local.has(address.split('@')[1]?.toLowerCase() ?? ''));
  }

  private resolveStatus(type: string, local: boolean): MessageStatus | undefined {
    const normalized = type.toLowerCase();

    // Local delivery is synchronous inside Stalwart: accepting the message into
    // the local queue means it lands in the recipient's INBOX. No delivery.*
    // event is emitted for this case, so the queue event is the confirmation.
    if (normalized.startsWith('queue.') && local) return 'DELIVERED';
    if (normalized.startsWith('queue.')) return 'SENT';

    if (normalized === 'delivery.delivered') return 'DELIVERED';
    if (normalized === 'delivery.dsn-perm-fail') return 'BOUNCED';
    if (normalized === 'delivery.dsn-temp-fail') return 'DEFERRED';
    if (normalized === 'delivery.failed') return 'DEFERRED';
    if (normalized === 'delivery.rcpt-to-rejected' || normalized === 'delivery.message-rejected') {
      return 'BOUNCED';
    }

    return undefined;
  }

  private withoutDowngrade(
    current: MessageStatus,
    next?: MessageStatus,
  ): MessageStatus | undefined {
    if (!next) return undefined;
    if (FINAL_STATUSES.includes(current) && !FINAL_STATUSES.includes(next)) return undefined;
    return next;
  }
}

function describe(event: StalwartEvent): string {
  const recipient = asStringArray(event.data.to).join(', ');
  const from = asString(event.data.from);
  const parts = [event.type];
  if (from) parts.push(`from ${from}`);
  if (recipient) parts.push(`to ${recipient}`);
  const queueId = asString(event.data.queueId);
  if (queueId) parts.push(`queue ${queueId}`);
  return parts.join(' · ');
}

function asString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'number') return String(value);
  return undefined;
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  const single = asString(value);
  return single ? [single] : [];
}
