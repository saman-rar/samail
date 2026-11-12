import type { AuthResponse, SetupStatusResponse, UserSummary } from '@samail/contracts';

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL && process.env.NEXT_PUBLIC_API_URL.length > 0
    ? process.env.NEXT_PUBLIC_API_URL
    : typeof window === 'undefined'
      ? // Server components cannot fetch a relative URL. In the compose stack
        // this is the internal service address; the browser always goes
        // same-origin through Caddy, so no public URL is baked into the image.
        (process.env.API_INTERNAL_URL ?? 'http://localhost:4000')
      : '';

/** Access tokens stay in memory only — never localStorage. */
let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Array<{ path: string; message: string }>;

  constructor(
    message: string,
    status: number,
    code: string,
    details?: Array<{ path: string; message: string }>,
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static async fromResponse(response: Response): Promise<ApiRequestError> {
    try {
      const body = (await response.json()) as {
        message?: string;
        code?: string;
        details?: Array<{ path: string; message: string }>;
      };
      return new ApiRequestError(
        body.message ?? `Request failed with status ${response.status}`,
        response.status,
        body.code ?? 'INTERNAL_ERROR',
        body.details,
      );
    } catch {
      return new ApiRequestError(
        `Request failed with status ${response.status}`,
        response.status,
        'INTERNAL_ERROR',
      );
    }
  }
}

interface ApiFetchOptions extends RequestInit {
  /** Set to false to avoid the automatic refresh-and-retry cycle. */
  retryOnUnauthorized?: boolean;
}

export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const { retryOnUnauthorized = true, headers, ...init } = options;

  const response = await fetch(`${API_BASE_URL}/api/v1${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      ...(headers as Record<string, string> | undefined),
    },
  });

  if (response.status === 401 && retryOnUnauthorized) {
    const session = await refreshSession();
    if (session) {
      return apiFetch<T>(path, { ...options, retryOnUnauthorized: false });
    }
  }

  if (!response.ok) {
    throw await ApiRequestError.fromResponse(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

/** Uses the httpOnly refresh cookie to mint a new access token. */
export async function refreshSession(): Promise<AuthResponse | null> {
  const response = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: { accept: 'application/json' },
  }).catch(() => null);

  if (!response || !response.ok) {
    accessToken = null;
    return null;
  }

  const session = (await response.json()) as AuthResponse;
  accessToken = session.accessToken;
  return session;
}

export async function fetchSetupStatus(): Promise<SetupStatusResponse> {
  const response = await fetch(`${API_BASE_URL}/api/v1/setup/status`, {
    cache: 'no-store',
    headers: { accept: 'application/json' },
  });
  if (!response.ok) {
    throw new ApiRequestError('Cannot reach the API', response.status, 'UNAVAILABLE');
  }
  return (await response.json()) as SetupStatusResponse;
}

export type { UserSummary };
