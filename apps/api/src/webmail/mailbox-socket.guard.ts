import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { ProjectRole } from '@samail/contracts';

import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { verifyMailToken } from './mail-principal';

/**
 * Project roles that may subscribe to a mailbox's push feed.
 *
 * Mirrors the HTTP policy in `WebmailService.context`: MEMBERs must use the
 * mailbox's own login (mail token) instead of project membership.
 */
const MAILBOX_ROLES: readonly ProjectRole[] = ['OWNER', 'ADMIN'];

export interface MailboxSocketPrincipal {
  mailboxId: string;
  /** Set only when the client authenticated with a dashboard token. */
  userId: string | null;
  via: 'mail-token' | 'dashboard-token';
}

interface SocketAuthFields {
  token?: string;
  mailboxId?: string;
}

/**
 * Handshake authentication for the `mail` namespace.
 *
 * Kept apart from the gateway so the token → mailbox mapping can be exercised
 * without a Socket.IO server: `verifyMailToken` is shared with the HTTP mail
 * guard, so a socket and a REST call accept exactly the same tokens.
 */
@Injectable()
export class MailboxSocketGuard {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Maps `client.handshake.auth` to the mailbox the socket may subscribe to.
   * Returns `null` for anything that must not connect: missing/expired token,
   * a dashboard token without a mailbox id, or a mailbox outside the caller's
   * projects.
   */
  async authenticate(auth: unknown): Promise<MailboxSocketPrincipal | null> {
    const { token, mailboxId } = readSocketAuth(auth);
    if (!token) return null;

    const principal = await verifyMailToken(this.jwt, this.config.jwtSecret, token);
    if (!principal) return null;

    if (principal.kind === 'mailbox') {
      return { mailboxId: principal.mailboxId, userId: null, via: 'mail-token' };
    }

    if (!mailboxId) return null;

    const allowed = await this.isProjectMember(principal.user.id, mailboxId);
    return allowed ? { mailboxId, userId: principal.user.id, via: 'dashboard-token' } : null;
  }

  /**
   * No CORS preflight exists for a WebSocket handshake, and the gateway
   * decorator cannot read `APP_CONFIG` (it runs at import time), so the HTTP
   * allow-list is applied here. A handshake without `Origin` comes from a
   * non-browser client and is left to the token check.
   */
  isOriginAllowed(origin: string | undefined): boolean {
    return origin === undefined || this.config.corsOrigins.includes(origin);
  }

  private async isProjectMember(userId: string, mailboxId: string): Promise<boolean> {
    const mailbox = await this.prisma.mailbox.findUnique({
      where: { id: mailboxId },
      select: { projectId: true },
    });
    if (!mailbox) return false;

    const membership = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId: mailbox.projectId, userId } },
      select: { role: true },
    });

    return membership !== null && MAILBOX_ROLES.includes(membership.role);
  }
}

/**
 * Reads `handshake.auth`, which is `unknown` on the wire. A malformed auth
 * object has to behave like a missing one: throwing here would surface as an
 * unhandled rejection inside the handshake middleware.
 */
function readSocketAuth(auth: unknown): SocketAuthFields {
  if (auth === null || typeof auth !== 'object') return {};

  const record = auth as Record<string, unknown>;
  const token = typeof record.token === 'string' ? record.token.trim() : '';
  const mailboxId = typeof record.mailboxId === 'string' ? record.mailboxId.trim() : '';

  return {
    token: token.length > 0 ? token : undefined,
    mailboxId: mailboxId.length > 0 ? mailboxId : undefined,
  };
}
