import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

import type { AppConfig } from '../config/env';

export const MAIL_QUEUE = 'mail';
export const MAIL_QUEUE_CONNECTION = 'MAIL_QUEUE_CONNECTION';

/**
 * BullMQ key prefix. The integration suites share Redis with the dev stack, and a
 * dev API left running would otherwise consume jobs enqueued against the test
 * database (the worker marks a message that does not exist there). Test runs get
 * their own keyspace so the two can never meet.
 */
export function mailQueuePrefix(config: AppConfig): string {
  return config.nodeEnv === 'test' ? 'bull-test' : 'bull';
}

export interface MailJobData {
  messageId: string;
}

@Injectable()
export class MailQueue implements OnModuleDestroy {
  constructor(
    @Inject(MAIL_QUEUE) private readonly queue: Queue<MailJobData>,
    @Inject(MAIL_QUEUE_CONNECTION) private readonly connection: Redis,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.queue.close().catch(() => undefined);
    if (this.connection.status !== 'end') {
      this.connection.disconnect();
    }
  }

  async enqueue(messageId: string): Promise<void> {
    await this.queue.add(
      'send',
      { messageId },
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: 500,
        removeOnFail: 1_000,
      },
    );
  }

  /** Used on shutdown and in tests. */
  async close(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
  async health(): Promise<boolean> {
    try {
      const counts = await this.queue.getJobCounts('waiting', 'active', 'failed');
      return typeof counts.waiting === 'number';
    } catch {
      return false;
    }
  }
}

/** BullMQ requires `maxRetriesPerRequest: null` for blocking connections. */
export function createQueueConnection(config: AppConfig): Redis {
  return new Redis(config.redisUrl, { maxRetriesPerRequest: null });
}
