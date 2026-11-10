import type { CookieSerializeOptions } from '@fastify/cookie';
import type { AuthResponse, UserSummary } from '@mailstack/contracts';

import type { AppConfig } from '../config/env';

export const REFRESH_COOKIE_NAME = 'mailstack_refresh';

/**
 * Non-sensitive routing hint. The refresh cookie is httpOnly *and* scoped to
 * `/api/v1/auth`, so the browser never sends it to `/overview`; the middleware
 * therefore uses this flag to decide whether a session might exist. It carries
 * no secret — the API still validates the refresh token on every exchange.
 */
export const SESSION_HINT_COOKIE_NAME = 'mailstack_session';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

/** Refresh cookies are scoped to the auth routes so they are never sent elsewhere. */
export function refreshCookieOptions(config: AppConfig): CookieSerializeOptions {
  return {
    path: '/api/v1/auth',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    maxAge: REFRESH_TOKEN_TTL_SECONDS,
  };
}

export function clearedRefreshCookieOptions(config: AppConfig): CookieSerializeOptions {
  const { maxAge: _maxAge, ...rest } = refreshCookieOptions(config);
  return rest;
}

export function sessionHintCookieOptions(config: AppConfig): CookieSerializeOptions {
  return {
    path: '/',
    httpOnly: false,
    sameSite: 'lax',
    secure: config.isProduction,
    maxAge: REFRESH_TOKEN_TTL_SECONDS,
  };
}

export interface IssuedTokens {
  response: AuthResponse;
  refreshToken: string;
}

export interface UserRecordLike {
  id: string;
  email: string;
  name: string | null;
  role: UserSummary['role'];
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export function toUserSummary(user: UserRecordLike): UserSummary {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    createdAt: user.createdAt.toISOString(),
  };
}
