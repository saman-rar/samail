import type { HealthResponse } from '@mailstack/contracts';
import {
  HealthResponseSchema,
  SendMailResponseSchema,
  SendNotificationResponseSchema,
  SendOtpResponseSchema,
  VerifyOtpResponseSchema,
} from '@mailstack/contracts';
import type {
  SendMailRequest,
  SendMailResponse,
  SendNotificationRequest,
  SendNotificationResponse,
  SendOtpRequest,
  SendOtpResponse,
  VerifyOtpRequest,
  VerifyOtpResponse,
} from '@mailstack/contracts';

import { MailstackApiError } from './errors';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Minimal structural contract for a response parser. Keeps the SDK free of a
 * direct zod dependency while accepting zod schemas from `@mailstack/contracts`.
 */
export interface SchemaLike<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false; error: unknown };
}

export interface MailstackClientOptions {
  /** Base URL of the mailstack API, e.g. `https://mail.example.com`. */
  baseUrl: string;
  /** Project API key. Required for every endpoint except `health()`. */
  apiKey?: string;
  /** Injectable fetch implementation, mainly for tests and exotic runtimes. */
  fetch?: FetchLike;
  /** Per-request timeout in milliseconds. Defaults to 15s. */
  timeoutMs?: number;
  /** Extra headers sent with every request (e.g. a tracing header). */
  defaultHeaders?: Record<string, string>;
}

export interface RequestOptions {
  signal?: AbortSignal;
}

interface InternalRequest<T> extends RequestOptions {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  schema: SchemaLike<T>;
  body?: unknown;
  authenticated: boolean;
}

const DEFAULT_TIMEOUT_MS = 15_000;

export class MailstackClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly defaultHeaders: Record<string, string>;

  constructor(options: MailstackClientOptions) {
    if (!options.baseUrl.trim()) {
      throw new TypeError('MailstackClient requires a baseUrl');
    }

    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.defaultHeaders = { accept: 'application/json', ...options.defaultHeaders };
  }

  /** Liveness/readiness probe. Does not require an API key. */
  async health(options: RequestOptions = {}): Promise<HealthResponse> {
    return this.request({
      method: 'GET',
      path: '/health',
      schema: HealthResponseSchema,
      authenticated: false,
      ...options,
    });
  }

  /** Queues a transactional email; requires the `mail:send` scope. */
  async sendMail(input: SendMailRequest, options: RequestOptions = {}): Promise<SendMailResponse> {
    return this.request({
      method: 'POST',
      path: '/api/v1/mail/send',
      schema: SendMailResponseSchema,
      body: input,
      authenticated: true,
      ...options,
    });
  }

  /** Generates and emails a one-time code; requires `otp:send`. */
  async sendOtp(input: SendOtpRequest, options: RequestOptions = {}): Promise<SendOtpResponse> {
    return this.request({
      method: 'POST',
      path: '/api/v1/otp/send',
      schema: SendOtpResponseSchema,
      body: input,
      authenticated: true,
      ...options,
    });
  }

  /** Verifies a one-time code; requires `otp:verify`. */
  async verifyOtp(
    input: VerifyOtpRequest,
    options: RequestOptions = {},
  ): Promise<VerifyOtpResponse> {
    return this.request({
      method: 'POST',
      path: '/api/v1/otp/verify',
      schema: VerifyOtpResponseSchema,
      body: input,
      authenticated: true,
      ...options,
    });
  }

  /** Sends one templated notification per recipient; requires `notifications:send`. */
  async sendNotifications(
    input: SendNotificationRequest,
    options: RequestOptions = {},
  ): Promise<SendNotificationResponse> {
    return this.request({
      method: 'POST',
      path: '/api/v1/notifications/send',
      schema: SendNotificationResponseSchema,
      body: input,
      authenticated: true,
      ...options,
    });
  }

  private async request<T>(request: InternalRequest<T>): Promise<T> {
    const headers = this.buildHeaders(request);
    const signal = this.combineSignals(request.signal);

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${request.path}`, {
        method: request.method,
        headers,
        signal,
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
      });
    } catch (error) {
      if (isAbortError(error)) {
        throw new MailstackApiError(`Request timed out after ${this.timeoutMs}ms`, {
          statusCode: 0,
          code: 'TIMEOUT',
          cause: error,
        });
      }
      throw new MailstackApiError('Network request failed', {
        statusCode: 0,
        code: 'NETWORK_ERROR',
        cause: error,
      });
    }

    if (!response.ok) {
      throw await MailstackApiError.fromResponse(response);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      throw new MailstackApiError('Response body was not valid JSON', {
        statusCode: response.status,
        code: 'INVALID_RESPONSE',
        requestId: response.headers.get('x-request-id') ?? undefined,
        cause: error,
      });
    }

    const parsed = request.schema.safeParse(payload);
    if (!parsed.success) {
      throw new MailstackApiError('Response did not match the expected schema', {
        statusCode: response.status,
        code: 'INVALID_RESPONSE',
        requestId: response.headers.get('x-request-id') ?? undefined,
        cause: parsed.error,
      });
    }

    return parsed.data;
  }

  private buildHeaders(request: InternalRequest<unknown>): Record<string, string> {
    const headers: Record<string, string> = { ...this.defaultHeaders };
    if (request.body !== undefined) headers['content-type'] = 'application/json';

    if (request.authenticated) {
      if (!this.apiKey) {
        throw new MailstackApiError('This endpoint requires an API key', {
          statusCode: 0,
          code: 'UNAUTHORIZED',
        });
      }
      headers['x-api-key'] = this.apiKey;
    }

    return headers;
  }

  private combineSignals(signal?: AbortSignal): AbortSignal {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    if (!signal) return timeout;
    return AbortSignal.any([signal, timeout]);
  }
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name: unknown }).name === 'TimeoutError'
  );
}
