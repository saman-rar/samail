import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { REDIS_CLIENT } from '../redis/redis.module';

export interface JmapSession {
  accountId: string;
  apiUrl: string;
  uploadUrl: string;
  downloadUrl: string;
}

const SESSION_TTL_SECONDS = 600;

/**
 * Per-mailbox JMAP sessions.
 *
 * The API authenticates as the mailbox itself (Basic auth with the password we
 * store encrypted), so every mailbox sees only its own account. The session
 * document is cached in Redis; Stalwart's advertised URLs are rewritten to our
 * own base URL because they are built from STALWART_PUBLIC_URL and would point
 * at the wrong host behind Docker.
 */
@Injectable()
export class JmapSessionService {
  private readonly logger = new Logger(JmapSessionService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async forMailbox(
    mailboxId: string,
    email: string,
    password: string,
    options: { cache?: boolean } = {},
  ): Promise<JmapSession> {
    const useCache = options.cache ?? true;
    const cacheKey = `jmap:session:${mailboxId}`;
    const cached = useCache ? await this.redis.get(cacheKey).catch(() => null) : null;
    if (cached) {
      return JSON.parse(cached) as JmapSession;
    }

    const authorization = `Basic ${Buffer.from(`${email}:${password}`).toString('base64')}`;
    const response = await fetch(`${this.config.stalwart.baseUrl}/.well-known/jmap`, {
      headers: { authorization, accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    }).catch((error: unknown) => {
      throw new Error(`Could not reach the mail server: ${String(error)}`);
    });

    if (!response.ok) {
      throw new Error(
        `Mailbox authentication failed (HTTP ${response.status}); the stored password may be stale`,
      );
    }

    const document = (await response.json()) as {
      accounts?: Record<string, unknown>;
      primaryAccounts?: Record<string, string>;
    };

    const accountId =
      document.primaryAccounts?.['urn:ietf:params:jmap:mail'] ??
      Object.keys(document.accounts ?? {})[0];

    if (!accountId) {
      throw new Error('The mail server returned no JMAP account for this mailbox');
    }

    const base = this.config.stalwart.baseUrl.replace(/\/+$/, '');
    const session: JmapSession = {
      accountId,
      apiUrl: `${base}/jmap/`,
      uploadUrl: `${base}/jmap/upload/${accountId}/`,
      downloadUrl: `${base}/jmap/download/${accountId}/{blobId}/{name}?accept={type}`,
    };

    await this.redis.set(cacheKey, JSON.stringify(session), 'EX', SESSION_TTL_SECONDS).catch(() => {
      this.logger.debug(`Could not cache the JMAP session for mailbox ${mailboxId}`);
    });

    return session;
  }

  async invalidate(mailboxId: string): Promise<void> {
    await this.redis.del(`jmap:session:${mailboxId}`).catch(() => undefined);
  }
}
