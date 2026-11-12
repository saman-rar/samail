import { Injectable, Logger } from '@nestjs/common';
import type { MessageStatus } from '@samail/contracts';
import type { Message } from '@prisma/client';

import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';

export interface StalwartEvent {
  type: string;
  createdAt?: string;
  data: Record<string, unknown>;
}

/**
 * Maps a Stalwart event type onto our message status.
 *
 * Local delivery is synchronous inside Stalwart: accepting the message into the
 * local queue means it landed in the recipient's INBOX, and no `delivery.*`
 * event is emitted for it.
 */
export function resolveStalwartStatus(
  type: string,
  localDelivery: boolean,
): MessageStatus | undefined {
  const normalized = type.toLowerCase();

  if (normalized.startsWith('queue.') && localDelivery) return 'DELIVERED';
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

const CORRELATION_WINDOW_MS = 15 * 60 * 1000;
const FINAL_STATUSES: MessageStatus[] = ['DELIVERED', 'BOUNCED', 'FAILED'];

interface Correlation {
  message: Message;
  /** True when only sender/recipient/time matched — never good enough for a final status. */
  ambiguous: boolean;
}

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
    const correlation = await this.correlate(event.data);
    if (!correlation) {
      // No Message row means this was not sent through our API: it is mail that
      // arrived from outside, which the stats view counts separately.
      await this.recordInbound(event);
      return false;
    }

    const { message } = correlation;

    const queueId = asString(event.data.queueId);
    if (queueId && message.stalwartQueueId !== queueId) {
      await this.prisma.message.update({
        where: { id: message.id },
        data: { stalwartQueueId: queueId },
      });
    }

    const local = await this.isLocalDelivery(message);
    const status = resolveStalwartStatus(event.type, local);

    // Gate E: a sender/recipient/time guess may support a non-final transition
    // (queued -> sent) but must never finalise delivery.
    const mayFinalise = !correlation.ambiguous;
    const decided = mayFinalise
      ? await this.aggregateStatus(message, event, status, local)
      : this.withoutDowngrade(message.status as MessageStatus, status);

    await this.mail.recordEvent({
      messageId: message.id,
      type: event.type,
      status: decided,
      detail: correlation.ambiguous
        ? `${describe(event)} · ambiguous correlation, status not finalised`
        : describe(event),
      payload: event,
    });

    return true;
  }

  /**
   * Gate E: a message with several recipients only counts as DELIVERED when at
   * least one recipient was delivered to; it is BOUNCED only when every
   * recipient failed permanently. Per-recipient outcomes are reconstructed from
   * the stored event payloads, so no extra table is needed.
   */
  private async aggregateStatus(
    message: Message,
    event: StalwartEvent,
    candidate: MessageStatus | undefined,
    localDelivery: boolean,
  ): Promise<MessageStatus | undefined> {
    if (!candidate) return undefined;

    const current = message.status as MessageStatus;
    if (!FINAL_STATUSES.includes(candidate)) {
      return this.withoutDowngrade(current, candidate);
    }

    const history = await this.prisma.messageEvent.findMany({
      where: { messageId: message.id },
      select: { type: true, payload: true },
      orderBy: { createdAt: 'asc' },
    });

    const outcomes = new Map<string, MessageStatus>();
    for (const row of history) {
      const resolved = resolveStalwartStatus(row.type, localDelivery);
      if (!resolved || !FINAL_STATUSES.includes(resolved)) continue;
      for (const recipient of recipientsFrom(row.payload)) outcomes.set(recipient, resolved);
    }
    for (const recipient of asStringArray(event.data.to)) {
      outcomes.set(recipient.toLowerCase(), candidate);
    }

    const recipients = message.to.map((address) => address.toLowerCase());
    if (recipients.length === 0) return candidate;

    const states = recipients.map((address) => outcomes.get(address));
    if (states.every((state) => state === 'DELIVERED')) return 'DELIVERED';
    if (states.every((state) => state === 'BOUNCED' || state === 'FAILED')) return 'BOUNCED';
    if (states.every((state) => state !== undefined)) {
      // Mixed: somebody received it. The per-recipient detail is in the events.
      return 'DELIVERED';
    }

    // Some recipients have not reported yet: a delivery to one of them still
    // counts, a bounce does not (it says nothing about the others).
    return candidate === 'DELIVERED' ? 'DELIVERED' : current;
  }

  private async correlate(data: Record<string, unknown>): Promise<Correlation | null> {
    const explicitId = asString(data.messageId);
    if (explicitId) {
      const byMessageId = await this.mail.findByMessageId(explicitId);
      if (byMessageId) return { message: byMessageId, ambiguous: false };
    }

    const queueId = asString(data.queueId);
    if (queueId) {
      const byQueue = await this.prisma.message.findFirst({
        where: { stalwartQueueId: queueId },
        orderBy: { createdAt: 'desc' },
      });
      if (byQueue) return { message: byQueue, ambiguous: false };
    }

    const from = asString(data.from);
    const recipients = asStringArray(data.to);
    if (from && recipients.length > 0) {
      const bySender = await this.prisma.message.findFirst({
        where: {
          fromAddress: from,
          to: { hasSome: recipients },
          createdAt: { gt: new Date(Date.now() - CORRELATION_WINDOW_MS) },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (bySender) return { message: bySender, ambiguous: true };
    }

    return null;
  }

  /** True when every recipient belongs to a domain this server hosts. */
  /**
   * Records mail that arrived from outside: there is no Message row to attach it
   * to, but the overview still needs inbound volume.
   */
  private async recordInbound(event: StalwartEvent): Promise<void> {
    const type = event.type.toLowerCase();
    if (type !== 'delivery.delivered' && !type.startsWith('queue.')) return;

    const recipient = asStringArray(event.data.to)[0];
    const fromAddr = asString(event.data.from);
    if (!recipient || !fromAddr) return;

    const queueId = asString(event.data.queueId);
    if (queueId) {
      const seen = await this.prisma.inboundMessage.findFirst({ where: { queueId } });
      if (seen) return;
    }

    const mailbox = await this.prisma.mailbox.findFirst({
      where: { email: recipient.toLowerCase() },
      select: { projectId: true },
    });

    let projectId = mailbox?.projectId ?? null;
    if (!projectId) {
      const domainName = recipient.split('@')[1]?.toLowerCase();
      if (domainName) {
        const domain = await this.prisma.domain.findUnique({
          where: { name: domainName },
          select: { projectId: true },
        });
        projectId = domain?.projectId ?? null;
      }
    }

    await this.prisma.inboundMessage.create({
      data: {
        projectId,
        recipient: recipient.toLowerCase(),
        fromAddr,
        subject: asString(event.data.subject) ?? null,
        queueId: queueId ?? null,
      },
    });
  }

  private async isLocalDelivery(message: Message): Promise<boolean> {
    const domains = await this.prisma.domain.findMany({
      where: { projectId: message.projectId },
      select: { name: true },
    });
    if (domains.length === 0) return false;

    const local = new Set(domains.map((domain) => domain.name.toLowerCase()));
    return message.to.every((address) => local.has(address.split('@')[1]?.toLowerCase() ?? ''));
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

/** Recipients from a stored MessageEvent payload (`{ type, data: { to } }`). */
function recipientsFrom(payload: unknown): string[] {
  if (payload === null || typeof payload !== 'object') return [];
  const data = (payload as { data?: unknown }).data;
  if (data === null || typeof data !== 'object') return [];
  return asStringArray((data as Record<string, unknown>).to).map((address) =>
    address.toLowerCase(),
  );
}
