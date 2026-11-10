import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  Body,
  Controller,
  Headers,
  Inject,
  Logger,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';

import { Public } from '../common/decorators/public.decorator';
import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { StalwartEventsService } from './stalwart-events.service';
import type { StalwartEvent } from './stalwart-events.service';

/**
 * Receives Stalwart's event batches.
 *
 * Authenticated with the shared secret header configured on the Stalwart
 * WebHook object (`x-webhook-secret`); an HMAC-SHA256 of the raw body in
 * `x-signature` is accepted too when a signature key is configured.
 */
@ApiExcludeController()
@Controller('webhooks')
export class StalwartWebhookController {
  private readonly logger = new Logger(StalwartWebhookController.name);

  constructor(
    private readonly events: StalwartEventsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Post('stalwart')
  async handle(
    @Body() payload: unknown,
    @Headers('x-webhook-secret') secretHeader?: string,
    @Headers('x-signature') signature?: string,
    @Req() request?: { rawBody?: Buffer },
  ): Promise<{ ok: true; processed: number }> {
    this.assertAuthenticated(payload, secretHeader, signature, request?.rawBody);

    const events = parseStalwartEvents(payload);
    this.logger.debug(
      `Stalwart webhook: ${events.map((event) => event.type).join(', ') || 'empty'}`,
    );

    const processed = await this.events.process(events);
    return { ok: true, processed };
  }

  private assertAuthenticated(
    payload: unknown,
    secretHeader: string | undefined,
    signature: string | undefined,
    rawBody: Buffer | undefined,
  ): void {
    const expected = this.config.stalwart.webhookSecret;

    if (secretHeader && safeEquals(secretHeader, expected)) return;

    if (signature && rawBody) {
      const digest = createHmac('sha256', expected).update(rawBody).digest('base64');
      if (safeEquals(signature, digest)) return;
    }

    this.logger.warn('Rejected a Stalwart webhook with a missing or invalid secret');
    throw new UnauthorizedException('Invalid webhook signature');
  }
}

/** Compares two strings without leaking length/content through timing. */
function safeEquals(candidate: string, expected: string): boolean {
  const left = Buffer.from(candidate);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Stalwart batches events as `{ events: [{ type, createdAt, data }] }`; each
 * event's payload lives under `data`.
 */
export function parseStalwartEvents(payload: unknown): StalwartEvent[] {
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as Record<string, unknown>;

  const rawEvents = Array.isArray(record.events) ? record.events : [record];

  const events: StalwartEvent[] = [];
  for (const raw of rawEvents) {
    if (!raw || typeof raw !== 'object') continue;
    const event = raw as Record<string, unknown>;
    const type = typeof event.type === 'string' ? event.type : undefined;
    if (!type) continue;

    const data =
      event.data && typeof event.data === 'object' && !Array.isArray(event.data)
        ? (event.data as Record<string, unknown>)
        : {};

    events.push({
      type,
      ...(typeof event.createdAt === 'string' ? { createdAt: event.createdAt } : {}),
      data,
    });
  }

  return events;
}
