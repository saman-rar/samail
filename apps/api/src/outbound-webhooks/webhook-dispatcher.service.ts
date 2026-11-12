import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { RequestOptions } from 'node:https';
import type { LookupFunction } from 'node:net';
import type { WebhookDelivery, WebhookEndpoint } from '@prisma/client';
import { Queue, Worker } from 'bullmq';
import type { Job } from 'bullmq';
import { Redis } from 'ioredis';

import { EncryptionService } from '../common/security/encryption.service';
import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { endpointWants } from './webhook-events';
import type { WebhookEvent, WebhookPayload } from './webhook-events';
import { signatureHeader, SIGNATURE_HEADER } from './webhook-signature';
import { pinnedLookup, validateWebhookUrl, WebhookUrlBlockedError } from './webhook-url-guard';

export const WEBHOOK_QUEUE = 'webhook';
export const WEBHOOK_QUEUE_NAME = 'webhook';
export const WEBHOOK_QUEUE_CONNECTION = 'WEBHOOK_QUEUE_CONNECTION';

const DELIVERY_TIMEOUT_MS = 10_000;
const RESPONSE_BODY_LIMIT = 300;

interface DeliveryJob {
  deliveryId: string;
}

/** Same isolation rule as the mail queue: test runs never share keys with dev. */
export function webhookQueuePrefix(config: AppConfig): string {
  return config.nodeEnv === 'test' ? 'bull-test' : 'bull';
}

/**
 * Outbound webhook fan-out.
 *
 * One row per (event, endpoint) is written before enqueueing, so the delivery log
 * is complete even if the process dies mid-flight; BullMQ owns the retry timing
 * and the worker rewrites the row on every attempt.
 */
@Injectable()
export class WebhookDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookDispatcher.name);
  private worker?: Worker<DeliveryJob>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    @Inject(WEBHOOK_QUEUE_CONNECTION) private readonly connection: Redis,
    @Inject(WEBHOOK_QUEUE) private readonly queue: Queue<DeliveryJob>,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.worker = new Worker<DeliveryJob>('webhook', (job) => this.attempt(job), {
      connection: this.connection,
      concurrency: 5,
      prefix: webhookQueuePrefix(this.config),
    });

    this.worker.on('failed', (job, error) => {
      this.logger.debug(`Webhook delivery ${job?.data.deliveryId ?? '?'} failed: ${error.message}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close().catch(() => undefined);
    await this.queue.close().catch(() => undefined);
    // The connection is dedicated to this module (BullMQ needs blocking
    // connections), so it has to be closed here or the process never exits.
    if (this.connection.status !== 'end') {
      this.connection.disconnect();
    }
  }

  /** Creates a delivery row per subscribed endpoint and enqueues the first attempt. */
  async dispatch(
    projectId: string,
    event: WebhookEvent,
    data: Record<string, unknown>,
  ): Promise<number> {
    const endpoints = await this.prisma.webhookEndpoint.findMany({
      where: { projectId, isActive: true },
    });

    const targets = endpoints.filter((endpoint) => endpointWants(endpoint.events, event));
    if (targets.length === 0) return 0;

    const createdAt = new Date().toISOString();

    for (const endpoint of targets) {
      const delivery = await this.prisma.webhookDelivery.create({
        data: {
          endpointId: endpoint.id,
          event,
          payload: {
            id: '',
            event,
            createdAt,
            projectId,
            data: data as never,
          } as never,
          status: 'PENDING',
        },
      });

      const payload: WebhookPayload = {
        id: delivery.id,
        event,
        createdAt,
        projectId,
        data,
      };

      await this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: { payload: payload as never },
      });

      await this.queue.add(
        'deliver',
        { deliveryId: delivery.id },
        {
          attempts: this.config.webhooks.maxAttempts,
          backoff: { type: 'exponential', delay: this.config.webhooks.backoffMs },
          removeOnComplete: 500,
          removeOnFail: 1_000,
        },
      );
    }

    return targets.length;
  }

  /** Sends a one-off `webhook.test` event and reports the synchronous result. */
  async sendTest(endpoint: WebhookEndpoint): Promise<{
    ok: boolean;
    status: number | null;
    error: string | null;
    deliveryId: string;
  }> {
    const createdAt = new Date().toISOString();
    const delivery = await this.prisma.webhookDelivery.create({
      data: {
        endpointId: endpoint.id,
        event: 'webhook.test',
        payload: {} as never,
        status: 'PENDING',
      },
    });

    const payload: WebhookPayload = {
      id: delivery.id,
      event: 'webhook.test',
      createdAt,
      projectId: endpoint.projectId,
      data: { message: 'This is a test delivery from Samail' },
    };

    await this.prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: { payload: payload as never },
    });

    const result = await this.post(endpoint, JSON.stringify(payload));
    await this.record(delivery, result, 1, true);

    return {
      ok: result.status !== null && result.status >= 200 && result.status < 300,
      status: result.status,
      error: result.error,
      deliveryId: delivery.id,
    };
  }

  /** One HTTP attempt. Throws on failure so BullMQ schedules the retry. */
  private async attempt(job: Job<DeliveryJob>): Promise<void> {
    const delivery = await this.prisma.webhookDelivery.findUnique({
      where: { id: job.data.deliveryId },
      include: { endpoint: true },
    });

    if (!delivery) return;
    if (!delivery.endpoint.isActive) {
      await this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: { status: 'FAILED', error: 'Endpoint disabled' },
      });
      return;
    }

    const result = await this.post(delivery.endpoint, JSON.stringify(delivery.payload));
    const attempt = job.attemptsMade + 1;
    const finalAttempt = attempt >= (job.opts.attempts ?? 1);

    await this.record(delivery, result, attempt, finalAttempt);

    if (result.status === null || result.status < 200 || result.status >= 300) {
      throw new Error(result.error ?? `Endpoint responded with HTTP ${String(result.status)}`);
    }
  }

  private async post(
    endpoint: WebhookEndpoint,
    body: string,
  ): Promise<{ status: number | null; error: string | null }> {
    // Gate A at delivery time: the URL was validated at registration, but DNS
    // can change. Resolve again and connect to exactly what was checked.
    let target;
    try {
      target = await validateWebhookUrl(endpoint.url, {
        allowPrivateTargets:
          this.config.nodeEnv === 'test' ||
          (!this.config.isProduction && this.config.webhooks.allowPrivateTargets),
      });
    } catch (error) {
      if (error instanceof WebhookUrlBlockedError) {
        return { status: null, error: error.message };
      }
      return { status: null, error: error instanceof Error ? error.message : String(error) };
    }

    let url: URL;
    try {
      url = new URL(target.url);
    } catch {
      return { status: null, error: 'Endpoint URL is not a valid URL' };
    }

    const secret = this.encryption.decrypt(endpoint.secret);
    const isHttps = url.protocol === 'https:';

    const options: RequestOptions = {
      protocol: url.protocol,
      hostname: target.hostname,
      port: url.port === '' ? undefined : Number(url.port),
      path: `${url.pathname}${url.search}`,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        'user-agent': 'Samail-Webhooks/1.0',
        [SIGNATURE_HEADER]: signatureHeader(secret, body),
      },
      // Node's request/socket timeout; a stalled peer is destroyed below.
      timeout: DELIVERY_TIMEOUT_MS,
      // Pinned resolver: no second DNS lookup, so no rebinding window.
      lookup: pinnedLookup(target.addresses) as unknown as LookupFunction,
      ...(isHttps ? { servername: target.hostname } : {}),
    };

    return new Promise((resolve) => {
      let settled = false;
      const finish = (result: { status: number | null; error: string | null }): void => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      const request = (isHttps ? httpsRequest : httpRequest)(options, (response) => {
        const status = response.statusCode ?? 0;
        const chunks: Buffer[] = [];
        let size = 0;

        response.on('data', (chunk: Buffer) => {
          if (size >= RESPONSE_BODY_LIMIT) return;
          chunks.push(chunk);
          size += chunk.length;
        });
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8').slice(0, RESPONSE_BODY_LIMIT);
          if (status >= 200 && status < 300) {
            finish({ status, error: null });
            return;
          }
          finish({ status, error: `HTTP ${String(status)}: ${text}` });
        });
        response.on('error', (error: Error) => finish({ status: null, error: error.message }));
      });

      request.on('timeout', () => {
        request.destroy(new Error(`timed out after ${String(DELIVERY_TIMEOUT_MS)} ms`));
      });
      request.on('error', (error: Error) => finish({ status: null, error: error.message }));
      request.end(body);
    });
  }

  private async record(
    delivery: WebhookDelivery,
    result: { status: number | null; error: string | null },
    attempt: number,
    finished: boolean,
  ): Promise<void> {
    const ok = result.status !== null && result.status >= 200 && result.status < 300;

    await this.prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        attempts: attempt,
        responseStatus: result.status,
        error: result.error,
        status: ok ? 'DELIVERED' : finished ? 'FAILED' : 'PENDING',
        deliveredAt: ok ? new Date() : null,
        nextAttemptAt:
          ok || finished
            ? null
            : new Date(Date.now() + this.config.webhooks.backoffMs * 2 ** Math.min(attempt, 6)),
      },
    });
  }
}
