'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type * as React from 'react';
import type { AuthResponse, SetupRequest, UserSummary } from '@mailstack/contracts';

import { apiFetch, refreshSession, setAccessToken, type ApiRequestError } from '@/lib/api-client';

type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  user: UserSummary | null;
  status: AuthStatus;
  login: (email: string, password: string) => Promise<void>;
  setup: (input: SetupRequest) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [user, setUser] = useState<UserSummary | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const session = await refreshSession();
      if (cancelled) return;
      setUser(session?.user ?? null);
      setStatus(session ? 'authenticated' : 'anonymous');
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const session = await apiFetch<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      retryOnUnauthorized: false,
    });
    setAccessToken(session.accessToken);
    setUser(session.user);
    setStatus('authenticated');
  }, []);

  const setup = useCallback(async (input: SetupRequest) => {
    const session = await apiFetch<AuthResponse>('/setup', {
      method: 'POST',
      body: JSON.stringify(input),
      retryOnUnauthorized: false,
    });
    setAccessToken(session.accessToken);
    setUser(session.user);
    setStatus('authenticated');
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch<{ ok: true }>('/auth/logout', { method: 'POST' });
    } catch (error) {
      // A revoked or expired session is already logged out from the client's view.
      void (error as ApiRequestError | undefined)?.status;
    } finally {
      setAccessToken(null);
      setUser(null);
      setStatus('anonymous');
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, status, login, setup, logout }),
    [user, status, login, setup, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return context;
}
