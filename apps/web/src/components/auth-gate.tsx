'use client';

import type * as React from 'react';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

import { useAuth } from '@/providers/auth-provider';

/**
 * Client-side guard for dashboard routes. Middleware already bounces requests
 * without a refresh cookie; this also covers revoked/expired sessions.
 */
export function AuthGate({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { status } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === 'anonymous') {
      router.replace('/login');
    }
  }, [status, router]);

  if (status !== 'authenticated') {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-sm text-muted-foreground">
          <div className="size-5 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
          Checking your session…
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
