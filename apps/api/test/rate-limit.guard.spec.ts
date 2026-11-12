import type { ExecutionContext } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';

import { RateLimitGuard } from '../src/common/guards/rate-limit.guard';
import type { AppConfig } from '../src/config/env';
import type { RateLimitService } from '../src/redis/rate-limit.service';

function contextFor(ip = '203.0.113.7'): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({
      getRequest: () => ({ ip }),
      getResponse: () => ({}),
    }),
  } as unknown as ExecutionContext;
}

function build(
  options: { limit: number; windowSeconds: number; bucket: string } | undefined,
  enabled = true,
) {
  const reflector = {
    getAllAndOverride: jest.fn(() => options),
  } as unknown as Reflector;

  const rateLimit = {
    consume: jest.fn(async () => ({ allowed: true, remaining: 1, resetSeconds: 30 })),
  } as unknown as RateLimitService;

  // Mirrors loadConfig(): the limiter is on outside tests, opt-in inside tests.
  const config = {
    nodeEnv: enabled ? 'development' : 'test',
    rateLimit: { enabled },
  } as unknown as AppConfig;
  const guard = new RateLimitGuard(reflector, rateLimit, config);

  return { guard, rateLimit, config };
}

describe('RateLimitGuard', () => {
  it('passes through routes without a limit', async () => {
    const { guard, rateLimit } = build(undefined);

    await expect(guard.canActivate(contextFor())).resolves.toBe(true);
    expect(rateLimit.consume).not.toHaveBeenCalled();
  });

  it('keys the bucket by IP and namespace', async () => {
    const { guard, rateLimit } = build({ bucket: 'auth:login', limit: 10, windowSeconds: 60 });

    await guard.canActivate(contextFor('198.51.100.9'));

    expect(rateLimit.consume).toHaveBeenCalledWith('auth:login:198.51.100.9', 10, 60);
  });

  it('throws 429 with the retry delay when the window is exhausted', async () => {
    const { guard, rateLimit } = build({ bucket: 'auth:login', limit: 10, windowSeconds: 60 });
    (rateLimit.consume as jest.Mock).mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetSeconds: 42,
    });

    await expect(guard.canActivate(contextFor())).rejects.toBeInstanceOf(HttpException);
    await expect(guard.canActivate(contextFor())).rejects.toThrow(/retry in 42s/);
  });

  it('is inert when the limiter is disabled (the test-environment default)', async () => {
    const { guard, rateLimit } = build(
      { bucket: 'auth:login', limit: 10, windowSeconds: 60 },
      false,
    );

    await expect(guard.canActivate(contextFor())).resolves.toBe(true);
    expect(rateLimit.consume).not.toHaveBeenCalled();
  });
});
