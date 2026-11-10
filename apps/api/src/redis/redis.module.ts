import { Global, Inject, Module } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';

export const REDIS_CLIENT = 'REDIS_CLIENT';

/** Closes the shared client so tests and shutdowns do not hang. */
class RedisLifecycle implements OnModuleDestroy {
  constructor(private readonly redis: Redis) {}

  async onModuleDestroy(): Promise<void> {
    if (this.redis.status !== 'end') {
      await this.redis.quit().catch(() => this.redis.disconnect());
    }
  }
}

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): Redis =>
        new Redis(config.redisUrl, {
          maxRetriesPerRequest: 3,
          enableOfflineQueue: true,
          lazyConnect: false,
        }),
    },
    {
      provide: 'REDIS_LIFECYCLE',
      inject: [REDIS_CLIENT],
      useFactory: (redis: Redis) => new RedisLifecycle(redis),
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule {}

export function injectRedis(): PropertyDecorator {
  return Inject(REDIS_CLIENT);
}
