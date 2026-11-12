import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import type { MailPushEvent } from '@samail/contracts';

import { EncryptionService } from '../common/security/encryption.service';
import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { JmapSessionService } from './jmap-session.service';
import { parseSseChunk } from './mail-push.sse';
import type { SseFrame } from './mail-push.sse';

/** Event the gateway emits on the `mail` namespace. */
export const MAIL_PUSH_EVENT = 'mail:push';

/**
 * Stalwart's event source: every change type, long-lived, one ping per 30s.
 *
 * `types=state` is rejected with HTTP 400 by v1.1.0 — `state` is the name of the
 * frame this endpoint *emits*, not a value it accepts. `types=*` returns the
 * state frames among the per-object ones, and `handleFrame` keeps only those.
 */
const EVENT_SOURCE_QUERY = 'types=*&closeafter=no&ping=30';
/** Consecutive SSE failures tolerated before falling back to polling. */
const MAX_SSE_ATTEMPTS = 3;
const RECONNECT_BASE_DELAY_MS = 1_000;
const POLL_INTERVAL_MS = 10_000;
const JMAP_USING = ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'];

interface MailboxCredentials {
  accountId: string;
  apiUrl: string;
  authorization: string;
}

interface MailboxListResponse {
  methodResponses?: Array<[string, { list?: Array<{ unreadEmails?: number }> }]>;
}

/**
 * One upstream feed per mailbox, shared by every socket in that mailbox's room.
 * `connections` is the refcount: the feed lives as long as it is above zero.
 */
class Subscription {
  connections = 1;
  readonly abort = new AbortController();
  aborted = false;
  /** Consecutive SSE failures; reset after every successful connect. */
  failures = 0;
  credentials: MailboxCredentials | null = null;
  pollTimer: NodeJS.Timeout | null = null;
  /** Unread total from the previous poll; `null` until the first sample. */
  lastUnread: number | null = null;
  done: Promise<void> | null = null;

  private readonly readyPromise: Promise<void>;
  private resolveReady!: () => void;

  constructor(
    readonly mailboxId: string,
    readonly publish: (event: MailPushEvent) => void,
  ) {
    this.readyPromise = new Promise<void>((resolve) => {
      this.resolveReady = resolve;
    });
  }

  /** Resolves once a connection is established or the first attempt fails. */
  markReady(): void {
    this.resolveReady();
  }

  ready(): Promise<void> {
    return this.readyPromise;
  }
}

/**
 * Server → browser mail push.
 *
 * Stalwart's JMAP event source is the primary signal: a `state` event means the
 * account changed and the client should refresh. Subscriptions are refcounted
 * per mailbox so N tabs of the same mailbox share one upstream connection, and
 * the feed only opens while at least one tab is connected.
 */
@Injectable()
export class MailPushService implements OnModuleDestroy {
  private readonly logger = new Logger(MailPushService.name);
  private readonly subscriptions = new Map<string, Subscription>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly sessions: JmapSessionService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Adds one subscriber. The first subscriber opens the upstream feed; later
   * ones only bump the refcount. `publish` emits into the mailbox room, so any
   * subscriber's callback reaches every socket of that mailbox.
   */
  async acquire(mailboxId: string, publish: (event: MailPushEvent) => void): Promise<void> {
    const existing = this.subscriptions.get(mailboxId);
    if (existing) {
      existing.connections += 1;
      return;
    }

    const subscription = new Subscription(mailboxId, publish);
    this.subscriptions.set(mailboxId, subscription);
    subscription.done = this.run(subscription);

    // Wait for the first attempt so a broken mailbox surfaces at connect time
    // instead of being swallowed by a detached promise.
    await subscription.ready();

    // Catch-up signal: the browser's `connect` fires before this method has even
    // opened the upstream stream, so any change made in that window would never
    // reach the socket. One stateChange when the feed comes up makes the client
    // refetch once and close the gap (and it is harmless when nothing was missed).
    await this.publishInitialState(subscription);
  }

  /** Emits one `stateChange` so a freshly subscribed client catches up. */
  private async publishInitialState(subscription: Subscription): Promise<void> {
    if (subscription.aborted) return;

    try {
      const credentials = await this.credentials(subscription);
      subscription.publish({
        type: 'stateChange',
        mailboxId: subscription.mailboxId,
        accountId: credentials.accountId,
        at: new Date().toISOString(),
      });
    } catch (error) {
      this.logger.warn(
        `Could not publish the initial state for mailbox ${subscription.mailboxId}: ${describeError(error)}`,
      );
    }
  }

  /** Removes one subscriber. The last one closes the upstream feed. */
  async release(mailboxId: string): Promise<void> {
    const subscription = this.subscriptions.get(mailboxId);
    if (!subscription) return;

    subscription.connections -= 1;
    if (subscription.connections > 0) return;

    this.subscriptions.delete(mailboxId);
    await this.stop(subscription);
  }

  async onModuleDestroy(): Promise<void> {
    const subscriptions = [...this.subscriptions.values()];
    this.subscriptions.clear();
    await Promise.all(subscriptions.map((subscription) => this.stop(subscription)));
  }

  private async stop(subscription: Subscription): Promise<void> {
    subscription.aborted = true;
    subscription.abort.abort();

    if (subscription.pollTimer) {
      clearInterval(subscription.pollTimer);
      subscription.pollTimer = null;
    }

    await subscription.done?.catch(() => undefined);
  }

  /**
   * SSE loop. A clean end of stream is a drop as well, so both paths spend the
   * reconnect budget; once it is exhausted the subscription switches to polling
   * until the last subscriber leaves (a later subscriber starts on SSE again).
   */
  private async run(subscription: Subscription): Promise<void> {
    try {
      while (!subscription.aborted) {
        try {
          await this.consume(subscription);
        } catch (error) {
          if (subscription.aborted) return;
          this.logger.warn(
            `Mail push stream for mailbox ${subscription.mailboxId} failed: ${describeError(error)}`,
          );
        }
        subscription.markReady();

        if (subscription.aborted) return;

        subscription.failures += 1;
        if (subscription.failures >= MAX_SSE_ATTEMPTS) {
          this.startPolling(subscription);
          return;
        }

        await delay(RECONNECT_BASE_DELAY_MS * subscription.failures, subscription.abort.signal);
      }
    } finally {
      subscription.markReady();
    }
  }

  /** Connects to the event source and reads it until it ends or fails. */
  private async consume(subscription: Subscription): Promise<void> {
    const credentials = await this.credentials(subscription);
    const response = await fetch(this.eventSourceUrl(), {
      headers: {
        authorization: credentials.authorization,
        accept: 'text/event-stream',
      },
      signal: subscription.abort.signal,
    });

    const body = response.body;
    if (!response.ok || !body) {
      throw new Error(`Event source responded with HTTP ${response.status}`);
    }

    subscription.failures = 0;
    // Connected: `acquire()` can return even though the stream stays open.
    subscription.markReady();

    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;

      const parsed = parseSseChunk(buffer, decoder.decode(value, { stream: true }));
      buffer = parsed.rest;

      for (const frame of parsed.frames) {
        this.handleFrame(subscription, credentials, frame);
      }
    }
  }

  private handleFrame(
    subscription: Subscription,
    credentials: MailboxCredentials,
    frame: SseFrame,
  ): void {
    // `state` is the only event type we ask Stalwart for; keep-alive frames are
    // comments and never reach this method.
    if (frame.event !== 'state') return;

    subscription.publish({
      type: 'stateChange',
      mailboxId: subscription.mailboxId,
      accountId: credentials.accountId,
      at: new Date().toISOString(),
    });
  }

  /**
   * Fallback when the event source cannot be held open: poll the mailbox counts
   * and signal `unread` when the total moves. The first sample only records the
   * baseline, otherwise every reconnect would look like a change.
   */
  private startPolling(subscription: Subscription): void {
    if (subscription.aborted || subscription.pollTimer) return;

    this.logger.warn(
      `Mail push stream for mailbox ${subscription.mailboxId} is unavailable; ` +
        `polling every ${POLL_INTERVAL_MS / 1_000}s`,
    );

    subscription.pollTimer = setInterval(() => {
      void this.poll(subscription);
    }, POLL_INTERVAL_MS);
    // Never keep the process (or a test run) alive just for the poll timer.
    subscription.pollTimer.unref();

    void this.poll(subscription);
  }

  private async poll(subscription: Subscription): Promise<void> {
    try {
      const credentials = await this.credentials(subscription);
      const response = await fetch(credentials.apiUrl, {
        method: 'POST',
        headers: {
          authorization: credentials.authorization,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          using: JMAP_USING,
          methodCalls: [
            [
              'Mailbox/get',
              {
                accountId: credentials.accountId,
                ids: null,
                properties: ['unreadEmails', 'totalEmails'],
              },
              'm',
            ],
          ],
        }),
        signal: subscription.abort.signal,
      });

      if (!response.ok) {
        throw new Error(`Mailbox/get responded with HTTP ${response.status}`);
      }

      const payload = (await response.json()) as MailboxListResponse;
      const mailboxes = payload.methodResponses?.[0]?.[1]?.list ?? [];
      const unread = mailboxes.reduce((total, mailbox) => total + (mailbox.unreadEmails ?? 0), 0);

      if (subscription.lastUnread !== null && unread !== subscription.lastUnread) {
        subscription.publish({
          type: 'unread',
          mailboxId: subscription.mailboxId,
          accountId: credentials.accountId,
          at: new Date().toISOString(),
        });
      }
      subscription.lastUnread = unread;
    } catch (error) {
      if (subscription.aborted) return;
      this.logger.warn(
        `Unread poll for mailbox ${subscription.mailboxId} failed: ${describeError(error)}`,
      );
    }
  }

  /**
   * Mailbox Basic auth plus its JMAP session, cached for the life of the
   * subscription. A rotated password therefore shows up as failing polls rather
   * than as credentials silently swapped under a live socket.
   */
  private async credentials(subscription: Subscription): Promise<MailboxCredentials> {
    if (subscription.credentials) return subscription.credentials;

    const mailbox = await this.prisma.mailbox.findUnique({
      where: { id: subscription.mailboxId },
      select: { id: true, email: true, passwordEnc: true },
    });
    if (!mailbox) {
      throw new Error('Mailbox not found');
    }

    const password = this.encryption.decrypt(mailbox.passwordEnc);
    const session = await this.sessions.forMailbox(mailbox.id, mailbox.email, password);

    subscription.credentials = {
      accountId: session.accountId,
      apiUrl: session.apiUrl,
      authorization: `Basic ${Buffer.from(`${mailbox.email}:${password}`).toString('base64')}`,
    };

    return subscription.credentials;
  }

  private eventSourceUrl(): string {
    const base = this.config.stalwart.baseUrl.replace(/\/+$/, '');
    // Stalwart advertises `eventSourceUrl` on the session document, but the URL
    // is fixed per deployment and our session type does not carry it.
    return `${base}/jmap/eventsource/?${EVENT_SOURCE_QUERY}`;
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Abortable sleep, so a stopping subscription does not wait out its backoff. */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }

    const finish = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };

    const timer = setTimeout(finish, ms);
    timer.unref();
    signal.addEventListener('abort', finish, { once: true });
  });
}
