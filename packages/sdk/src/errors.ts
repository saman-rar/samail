import type { ApiErrorCode, ApiErrorDetail } from '@mailstack/contracts';
import { ApiErrorSchema } from '@mailstack/contracts';

export type MailstackErrorCode = ApiErrorCode | 'NETWORK_ERROR' | 'TIMEOUT' | 'INVALID_RESPONSE';

export interface MailstackApiErrorOptions {
  statusCode: number;
  code: MailstackErrorCode;
  requestId?: string;
  details?: ApiErrorDetail[];
  cause?: unknown;
}

/**
 * Every failure raised by the SDK is an instance of this class, so callers can
 * branch on `error.code` without inspecting HTTP status codes themselves.
 */
export class MailstackApiError extends Error {
  readonly statusCode: number;
  readonly code: MailstackErrorCode;
  readonly requestId?: string;
  readonly details?: ApiErrorDetail[];

  constructor(message: string, options: MailstackApiErrorOptions) {
    super(message, { cause: options.cause });
    this.name = 'MailstackApiError';
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.requestId = options.requestId;
    this.details = options.details;
  }

  static async fromResponse(response: Response): Promise<MailstackApiError> {
    const statusCode = response.status;
    const fallbackCode = statusToCode(statusCode);

    try {
      const body: unknown = await response.json();
      const parsed = ApiErrorSchema.safeParse(body);

      if (!parsed.success) {
        return new MailstackApiError(
          bodyToMessage(body) ?? `Request failed with status ${statusCode}`,
          {
            statusCode,
            code: fallbackCode,
          },
        );
      }

      return new MailstackApiError(parsed.data.message, {
        statusCode: parsed.data.statusCode,
        code: parsed.data.code,
        requestId: parsed.data.requestId,
        details: parsed.data.details,
      });
    } catch (error) {
      return new MailstackApiError(`Request failed with status ${statusCode}`, {
        statusCode,
        code: fallbackCode,
        cause: error,
      });
    }
  }
}

function bodyToMessage(body: unknown): string | undefined {
  if (typeof body === 'object' && body !== null && 'message' in body) {
    const { message } = body as { message: unknown };
    if (typeof message === 'string' && message.length > 0) return message;
    if (Array.isArray(message)) return message.filter((m) => typeof m === 'string').join(', ');
  }
  return undefined;
}

function statusToCode(status: number): MailstackErrorCode {
  switch (status) {
    case 400:
      return 'BAD_REQUEST';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 422:
      return 'UNPROCESSABLE_ENTITY';
    case 429:
      return 'RATE_LIMITED';
    case 503:
      return 'UNAVAILABLE';
    default:
      return 'INTERNAL_ERROR';
  }
}
