import { Global, Module } from '@nestjs/common';

import { RedisModule } from './redis.module';
import { RateLimitService } from './rate-limit.service';

@Global()
@Module({
  imports: [RedisModule],
  providers: [RateLimitService],
  exports: [RateLimitService, RedisModule],
})
export class RateLimitModule {}
