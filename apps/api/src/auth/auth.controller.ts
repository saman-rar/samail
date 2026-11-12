import { Body, Controller, Get, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthResponse, SetupStatusResponse, UserSummary } from '@samail/contracts';
import '@fastify/cookie';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { RateLimit } from '../common/decorators/rate-limit.decorator';
import { RateLimitGuard } from '../common/guards/rate-limit.guard';
import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { LoginDto, SetupDto } from './auth.dto';
import {
  REFRESH_COOKIE_NAME,
  SESSION_HINT_COOKIE_NAME,
  clearedRefreshCookieOptions,
  refreshCookieOptions,
  sessionHintCookieOptions,
} from './auth.cookies';
import { AuthService } from './auth.service';

@ApiTags('auth')
@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Get('setup/status')
  @ApiOperation({ summary: 'Whether the first-run setup wizard is still required' })
  setupStatus(): Promise<SetupStatusResponse> {
    return this.auth.getSetupStatus();
  }

  @Public()
  @Post('setup')
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'auth:setup', limit: 5, windowSeconds: 300 })
  @ApiOperation({ summary: 'Create the first SUPERADMIN and sign in' })
  async setup(
    @Body() body: SetupDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthResponse> {
    const issued = await this.auth.setup(body);
    this.setSessionCookies(reply, issued.refreshToken);
    return issued.response;
  }

  @Public()
  @Post('auth/login')
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'auth:login', limit: 10, windowSeconds: 60 })
  @ApiOperation({ summary: 'Exchange email + password for an access token' })
  async login(
    @Body() body: LoginDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthResponse> {
    const issued = await this.auth.login(body);
    this.setSessionCookies(reply, issued.refreshToken);
    return issued.response;
  }

  @Public()
  @Post('auth/refresh')
  @UseGuards(RateLimitGuard)
  @RateLimit({ bucket: 'auth:refresh', limit: 60, windowSeconds: 60 })
  @ApiOperation({ summary: 'Rotate the refresh cookie into a new access token' })
  async refresh(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthResponse> {
    const issued = await this.auth.refresh(request.cookies[REFRESH_COOKIE_NAME]);
    this.setSessionCookies(reply, issued.refreshToken);
    return issued.response;
  }

  @Post('auth/logout')
  @ApiOperation({ summary: 'Revoke refresh tokens and clear the cookie' })
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ ok: true }> {
    await this.auth.logout(user.id);
    reply.clearCookie(REFRESH_COOKIE_NAME, clearedRefreshCookieOptions(this.config));
    reply.clearCookie(SESSION_HINT_COOKIE_NAME, { path: '/' });
    return { ok: true };
  }

  @Get('auth/me')
  @ApiOperation({ summary: 'Profile of the authenticated user' })
  me(@CurrentUser() user: AuthenticatedUser): Promise<UserSummary> {
    return this.auth.getProfile(user.id);
  }

  private setSessionCookies(reply: FastifyReply, refreshToken: string): void {
    reply.setCookie(REFRESH_COOKIE_NAME, refreshToken, refreshCookieOptions(this.config));
    reply.setCookie(SESSION_HINT_COOKIE_NAME, '1', sessionHintCookieOptions(this.config));
  }
}
