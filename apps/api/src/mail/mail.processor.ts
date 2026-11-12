import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { Message } from '@prisma/client';
import { Worker } from 'bullmq';
import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';

import { EncryptionService } from '../common/security/encryption.service';
import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { MAIL_QUEUE, MAIL_QUEUE_CONNECTION, mailQueuePrefix } from './mail.queue';
import type { MailJobData } from './mail.queue';
import { MailTransportService } from './mail-transport.service';

/**
 * BullMQ worker for outbound mail.
 *
 * Retries are delegated to BullMQ (3 attempts, exponential backoff). A failed
 * attempt returns the message to QUEUED so the retry is not skipped; only the
 * final failure marks it FAILED.
 */
@Injectable()
export class MailProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MailProcessor.name);
  private worker?: Worker<MailJobData>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly transport: MailTransportService,
    private readonly encryption: EncryptionService,
    @Inject(MAIL_QUEUE_CONNECTION) private readonly connection: Redis,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.worker = new Worker<MailJobData>(MAIL_QUEUE, (job) => this.handle(job), {
      connection: this.connection,
      concurrency: 5,
      prefix: mailQueuePrefix(this.config),
    });

    this.worker.on('failed', (job, error) => {
      this.logger.warn(`Mail job ${job?.id ?? '?'} failed: ${error.message}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }

  private async handle(job: Job<MailJobData>): Promise<void> {
    const message = await this.prisma.message.findUnique({
      where: { id: job.data.messageId },
    });
    if (!message) return;
    if (message.status === 'SENT' || message.status === 'DELIVERED') return;

    const domain = await this.prisma.domain.findFirst({
      where: {
        projectId: message.projectId,
        OR: [
          { serviceAccountEmail: message.fromAddress },
          { name: message.fromAddress.split('@')[1] ?? '' },
        ],
      },
    });

    if (!domain?.serviceAccountEmail || !domain.serviceAccountPassword) {
      await this.failPermanently(message, 'No sending account for the sender domain');
      return;
    }

    await this.prisma.message.update({
      where: { id: message.id },
      data: { status: 'SENDING' },
    });

    try {
      const result = await this.transport.send(
        {
          from: message.fromAddress,
          fromName: message.fromName,
          to: message.to,
          cc: message.cc,
          bcc: message.bcc,
          subject: message.subject,
          html: message.html,
          text: message.text,
          messageId: message.messageId ?? this.transport.newMessageId(domain.name),
        },
        {
          user: domain.serviceAccountEmail,
          pass: this.encryption.decrypt(domain.serviceAccountPassword),
        },
      );

      await this.prisma.message.update({
        where: { id: message.id },
        data: { status: 'SENT', sentAt: new Date(), error: null },
      });
      await this.prisma.messageEvent.create({
        data: {
          messageId: message.id,
          type: 'sent',
          detail: result.response,
          payload: { accepted: result.accepted, rejected: result.rejected },
        },
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const isFinalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);

      if (isFinalAttempt) {
        await this.failPermanently(message, detail);
        return;
      }

      await this.prisma.message
        .update({
          where: { id: message.id },
          data: { status: 'QUEUED', error: detail },
        })
        // The message can be deleted while a send is in flight (test cleanup,
        // admin deletion). That is not a failure worth retrying forever.
        .catch(() => undefined);
      await this.prisma.messageEvent
        .create({ data: { messageId: message.id, type: 'retry', detail } })
        .catch(() => undefined);
      throw error;
    }
  }

  private async failPermanently(message: Message, detail: string): Promise<void> {
    await this.prisma.message
      .update({ where: { id: message.id }, data: { status: 'FAILED', error: detail } })
      .catch(() => undefined);
    await this.prisma.messageEvent
      .create({ data: { messageId: message.id, type: 'failed', detail } })
      .catch(() => undefined);
  }
}
