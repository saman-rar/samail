import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import type {
  AuthResponse,
  LoginRequest,
  SetupRequest,
  SetupStatusResponse,
  UserRole,
  UserSummary,
} from '@samail/contracts';
import type { User } from '@prisma/client';

import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { PasswordService } from '../common/security/password.service';
import { PrismaService } from '../prisma/prisma.service';
import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS, toUserSummary } from './auth.cookies';
import type { IssuedTokens } from './auth.cookies';

interface TokenClaims {
  sub: string;
  email: string;
  role: UserRole;
  tv: number;
  typ: 'access' | 'refresh';
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly passwords: PasswordService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async getSetupStatus(): Promise<SetupStatusResponse> {
    const superadmins = await this.prisma.user.count({ where: { role: 'SUPERADMIN' } });
    return {
      requiresSetup: superadmins === 0,
      requiresSetupToken: this.config.setup.token !== null,
    };
  }

  /**
   * First-run wizard: creates the only SUPERADMIN and signs them in.
   *
   * Gate I: protected by a one-time token when one is configured (always in
   * production), and race-safe — a Postgres advisory lock serialises concurrent
   * attempts so two fresh setups can never both create an administrator.
   */
  async setup(input: SetupRequest): Promise<IssuedTokens> {
    this.assertSetupToken(input.setupToken);

    const user = await this.prisma.$transaction(async (tx) => {
      // Transaction-scoped lock: released automatically on commit/rollback.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(917001)`;

      const superadmins = await tx.user.count({ where: { role: 'SUPERADMIN' } });
      if (superadmins > 0) {
        throw new ConflictException('Setup has already been completed');
      }

      return tx.user.create({
        data: {
          email: input.email.toLowerCase(),
          name: input.name,
          passwordHash: await this.passwords.hash(input.password),
          role: 'SUPERADMIN',
        },
      });
    });

    return this.issueTokens(user);
  }

  /**
   * Constant-time comparison over SHA-256 digests, so neither the token value
   * nor its length leaks through timing. A server without a configured token
   * (development) keeps the wizard open; production cannot start without one.
   */
  private assertSetupToken(provided: string | undefined): void {
    const expected = this.config.setup.token;
    if (expected === null) return;

    if (!provided) {
      throw new UnauthorizedException('Setup token is required');
    }

    const providedDigest = createHash('sha256').update(provided).digest();
    const expectedDigest = createHash('sha256').update(expected).digest();
    if (!timingSafeEqual(providedDigest, expectedDigest)) {
      throw new UnauthorizedException('Invalid setup token');
    }
  }

  async login(input: LoginRequest): Promise<IssuedTokens> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email.toLowerCase() },
    });

    // Always run a verification to keep timing comparable for unknown emails.
    const passwordHash =
      user?.passwordHash ??
      '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$0000000000000000000000000000000000000000000';
    const valid = await this.passwords.verify(passwordHash, input.password);

    if (!user || !valid || !user.isActive) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return this.issueTokens(updated);
  }

  async refresh(refreshToken: string | undefined): Promise<IssuedTokens> {
    if (!refreshToken) {
      throw new UnauthorizedException('Missing refresh token');
    }

    let claims: TokenClaims;
    try {
      claims = await this.jwt.verifyAsync<TokenClaims>(refreshToken, {
        secret: this.config.jwtSecret,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (claims.typ !== 'refresh') {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.prisma.user.findUnique({ where: { id: claims.sub } });
    if (!user || !user.isActive || user.tokenVersion !== claims.tv) {
      throw new UnauthorizedException('Session has been revoked');
    }

    return this.issueTokens(user);
  }

  /** Revokes every refresh token by bumping the user's token version. */
  async logout(userId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { tokenVersion: { increment: 1 } },
    });
  }

  async getProfile(userId: string): Promise<UserSummary> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User no longer exists');
    }
    return toUserSummary(user);
  }

  private async issueTokens(user: User): Promise<IssuedTokens> {
    const claims = {
      sub: user.id,
      email: user.email,
      role: user.role as UserRole,
      tv: user.tokenVersion,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync({ ...claims, typ: 'access' } satisfies TokenClaims, {
        secret: this.config.jwtSecret,
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      }),
      this.jwt.signAsync({ ...claims, typ: 'refresh' } satisfies TokenClaims, {
        secret: this.config.jwtSecret,
        expiresIn: REFRESH_TOKEN_TTL_SECONDS,
      }),
    ]);

    const response: AuthResponse = {
      accessToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user: toUserSummary(user),
    };

    return { response, refreshToken };
  }
}
