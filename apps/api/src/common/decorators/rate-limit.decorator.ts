import { SetMetadata } from '@nestjs/common';

export interface RateLimitOptions {
  /** Requests allowed per window, per IP. */
  limit: number;
  windowSeconds: number;
  /** Namespace so different routes do not share a bucket. */
  bucket: string;
}

export const RATE_LIMIT_KEY = 'samail:rate-limit';

/** Marks a route as IP-throttled. Enforced by `RateLimitGuard`. */
export const RateLimit = (options: RateLimitOptions): MethodDecorator =>
  SetMetadata(RATE_LIMIT_KEY, options);
