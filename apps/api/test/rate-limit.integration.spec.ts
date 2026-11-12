import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Redis } from 'ioredis';

import { createApp } from '../src/app.factory';
import { loadConfig } from '../src/config/env';
import type { AppConfig } from '../src/config/env';
import { loadEnvFiles } from '../src/config/env-file';

/**
 * Gate H: the limiter must produce a real HTTP 429, and it must key on the
 * socket address — a client-supplied `X-Forwarded-For` cannot buy a fresh
 * bucket when `trustProxy` is off.
 *
 * The app is built with `rateLimit.enabled: true` (what `RATE_LIMIT_FORCE=1`
 * does), because the rest of the suite would share one loopback bucket.
 */
describe('gate H: per-IP login rate limiting over HTTP', () => {
  let app: NestFastifyApplication;
  let redis: Redis;

  const attempt = async (forwardedFor: string): Promise<number> => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'x-forwarded-for': forwardedFor },
      payload: { email: 'nobody@example.com', password: 'definitely-wrong-password' },
    });
    return response.statusCode;
  };

  beforeAll(async () => {
    loadEnvFiles();
    const config: AppConfig = { ...loadConfig(), rateLimit: { enabled: true } };

    // Start from an empty window so the first assertion is deterministic even
    // when another spec logged in through loopback a moment earlier.
    redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
    const keys = await redis.keys('ratelimit:auth:login:*');
    if (keys.length > 0) await redis.del(...keys);

    app = await createApp(config);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (redis && redis.status !== 'end') await redis.quit();
  });

  it('throttles after the limit and ignores a spoofed forwarding header', async () => {
    // The limiter uses a fixed 60-second window (see RateLimitService). Start
    // near the beginning of a window so the loop and the spoof check below
    // cannot straddle a reset — otherwise a boundary would legitimately clear
    // the counter mid-test.
    const windowSeconds = 60;
    const secondsIntoWindow = Math.floor(Date.now() / 1000) % windowSeconds;
    const remaining = windowSeconds - secondsIntoWindow;
    if (remaining < 20) {
      await new Promise((resolve) => setTimeout(resolve, (remaining + 1) * 1000));
    }

    const keys = await redis.keys('ratelimit:auth:login:*');
    if (keys.length > 0) await redis.del(...keys);

    let throttled = false;

    for (let index = 0; index < 15 && !throttled; index += 1) {
      const status = await attempt('203.0.113.9');
      if (status === 429) {
        throttled = true;
        break;
      }
      // Allowed attempts fail authentication, not validation.
      expect(status).toBe(401);
    }

    expect(throttled).toBe(true);

    // Same socket, different claimed client address: still throttled.
    const spoofed = await attempt('198.51.100.77');
    expect(spoofed).toBe(429);
  }, 60_000);
});
