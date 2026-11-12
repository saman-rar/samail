import { Redis } from 'ioredis';

import type { AppConfig } from '../config/env';

/** BullMQ blocking connections need `maxRetriesPerRequest: null`. */
export function createWebhookQueueConnection(config: AppConfig): Redis {
  return new Redis(config.redisUrl, { maxRetriesPerRequest: null });
}
