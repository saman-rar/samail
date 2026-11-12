import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';

import { APP_CONFIG } from '../../config/config.constants';
import type { AppConfig } from '../../config/env';
import { RateLimitService } from '../../redis/rate-limit.service';
import { RATE_LIMIT_KEY } from '../decorators/rate-limit.decorator';
import type { RateLimitOptions } from '../decorators/rate-limit.decorator';

/**
 * Per-IP throttle for credential endpoints. Route-level opt-in: only handlers
 * decorated with `@RateLimit` are limited, so ordinary API traffic is untouched.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rateLimit: RateLimitService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const options = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!options) return true;
    // Disabled under NODE_ENV=test unless RATE_LIMIT_FORCE=1, because every
    // suite talks over loopback and would share one bucket. Production and
    // development always run it.
    if (!this.config.rateLimit.enabled) return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const result = await this.rateLimit.consume(
      `${options.bucket}:${request.ip}`,
      options.limit,
      options.windowSeconds,
    );

    if (!result.allowed) {
      throw new HttpException(
        `Too many attempts; retry in ${result.resetSeconds}s`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }
}
