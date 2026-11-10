import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { RateLimitService } from '../redis/rate-limit.service';
import { ApiKeyHasher } from './api-key.crypto';
import type { ApiKeyRequest } from './api-key.decorators';

const KEY_PREFIX_LENGTH = 12;
const DEFAULT_REQUESTS_PER_MINUTE = 120;

/**
 * Authenticates external applications via `x-api-key`.
 *
 * Keys are stored as SHA-256 hashes; the prefix allows a single indexed lookup
 * before the constant-time hash comparison. Every accepted request is counted
 * against a per-key Redis window.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hasher: ApiKeyHasher,
    private readonly rateLimit: RateLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ApiKeyRequest>();
    const header = request.headers['x-api-key'];
    const raw = Array.isArray(header) ? header[0] : header;

    if (!raw || !raw.startsWith('msk_')) {
      throw new UnauthorizedException('Missing or malformed x-api-key header');
    }

    const prefix = raw.slice(0, KEY_PREFIX_LENGTH);
    const record = await this.prisma.apiKey.findUnique({ where: { prefix } });

    if (!record || !this.hasher.matches(record.keyHash, raw)) {
      throw new UnauthorizedException('Invalid API key');
    }
    if (record.revokedAt) {
      throw new UnauthorizedException('API key has been revoked');
    }
    if (record.expiresAt && record.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('API key has expired');
    }

    const limit = await this.rateLimit.consume(
      `apikey:${record.id}`,
      DEFAULT_REQUESTS_PER_MINUTE,
      60,
    );
    if (!limit.allowed) {
      throw new HttpException('Rate limit exceeded', HttpStatus.TOO_MANY_REQUESTS);
    }

    request.apiKey = {
      id: record.id,
      projectId: record.projectId,
      scopes: record.scopes,
    };

    // Usage tracking must never fail a request.
    void this.prisma.apiKey
      .update({ where: { id: record.id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);

    return true;
  }
}
