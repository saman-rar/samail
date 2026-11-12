import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { UserRole } from '@samail/contracts';

import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { createParamDecorator } from '@nestjs/common';

/** Who is calling the webmail API: a dashboard user or one mailbox. */
export type MailPrincipal =
  { kind: 'user'; user: AuthenticatedUser } | { kind: 'mailbox'; mailboxId: string; email: string };

export interface MailTokenPayload {
  sub: string;
  email: string;
  typ: 'mail';
  kind: 'mailbox';
}

interface AccessPayload {
  sub: string;
  email: string;
  role: UserRole;
  tv: number;
  typ: 'access';
}

export interface MailRequest {
  headers: Record<string, string | string[] | undefined>;
  mailPrincipal?: MailPrincipal;
}

/**
 * Applied to the webmail controllers, which are marked `@Public()` so the global
 * dashboard guard steps aside. Accepts a dashboard access token (project
 * members) or a mail token minted after the mailbox password was verified.
 */
@Injectable()
export class MailAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<MailRequest>();
    const rawHeader = request.headers.authorization;
    const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : undefined;
    if (!token) {
      throw new UnauthorizedException('Missing bearer token');
    }

    const principal = await verifyMailToken(this.jwt, this.config.jwtSecret, token);
    if (!principal) {
      throw new UnauthorizedException('Invalid or expired token');
    }

    // Gate D: a token is only a claim — the account/mailbox state decides.
    if (principal.kind === 'user') {
      const user = await this.prisma.user.findUnique({
        where: { id: principal.user.id },
        select: { id: true, email: true, role: true, tokenVersion: true, isActive: true },
      });
      if (!user || !user.isActive || user.tokenVersion !== principal.user.tokenVersion) {
        throw new UnauthorizedException('Session has been revoked');
      }
      request.mailPrincipal = {
        kind: 'user',
        user: {
          id: user.id,
          email: user.email,
          role: user.role,
          tokenVersion: user.tokenVersion,
        },
      };
      return true;
    }

    const mailbox = await this.prisma.mailbox.findUnique({
      where: { id: principal.mailboxId },
      select: { isActive: true },
    });
    if (!mailbox || !mailbox.isActive) {
      throw new UnauthorizedException('Mailbox is not available');
    }

    request.mailPrincipal = principal;
    return true;
  }
}

/** Pure token → principal mapping, kept separate so it is unit-testable. */
export async function verifyMailToken(
  jwt: JwtService,
  secret: string,
  token: string,
): Promise<MailPrincipal | null> {
  try {
    const payload = await jwt.verifyAsync<AccessPayload | MailTokenPayload>(token, { secret });

    if (payload.typ === 'mail' && (payload as MailTokenPayload).kind === 'mailbox') {
      const mail = payload as MailTokenPayload;
      return { kind: 'mailbox', mailboxId: mail.sub, email: mail.email };
    }

    if (payload.typ === 'access') {
      const access = payload as AccessPayload;
      return {
        kind: 'user',
        user: {
          id: access.sub,
          email: access.email,
          role: access.role,
          tokenVersion: access.tv,
        },
      };
    }

    return null;
  } catch {
    return null;
  }
}

export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, context: ExecutionContext): MailPrincipal => {
    const request = context.switchToHttp().getRequest<MailRequest>();
    if (!request.mailPrincipal) {
      throw new Error('CurrentPrincipal used on a route without MailAuthGuard');
    }
    return request.mailPrincipal;
  },
);
