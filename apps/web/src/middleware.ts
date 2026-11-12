import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const PROTECTED_PREFIXES = [
  '/overview',
  '/projects',
  '/domains',
  '/mailboxes',
  '/templates',
  '/logs',
  '/api-keys',
  '/webhooks',
  '/audit',
  '/settings',
];

/**
 * Routing hint only: the refresh cookie is httpOnly and scoped to
 * `/api/v1/auth`, so it never reaches these paths. A missing hint means there is
 * no session to restore; the API still validates every token.
 */
const SESSION_HINT_COOKIE = 'samail_session';

export function middleware(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (isProtected && !request.cookies.get(SESSION_HINT_COOKIE)) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('next', pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/health).*)'],
};
