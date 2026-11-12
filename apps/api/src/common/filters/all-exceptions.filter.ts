import { Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { ApiError, ApiErrorCode } from '@samail/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { ZodValidationException } from 'nestjs-zod';

const STATUS_TO_CODE: Record<number, ApiErrorCode> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'BAD_REQUEST',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
  503: 'UNAVAILABLE',
};

interface NormalizedError {
  statusCode: number;
  message: string;
  details?: Array<{ path: string; message: string }>;
}

/**
 * Converts every thrown value into the `ApiError` contract so clients never
 * have to parse framework-specific error shapes.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<FastifyReply>();
    const request = context.getRequest<FastifyRequest>();

    const normalized = this.normalize(exception);
    const requestId = this.readRequestId(request);

    if (requestId && !response.hasHeader('x-request-id')) {
      void response.header('x-request-id', requestId);
    }

    if (normalized.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${request.method} ${request.url} failed: ${normalized.message}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    const body: ApiError = {
      statusCode: normalized.statusCode,
      code: STATUS_TO_CODE[normalized.statusCode] ?? 'INTERNAL_ERROR',
      message: normalized.message,
      ...(normalized.details ? { details: normalized.details } : {}),
      ...(requestId ? { requestId } : {}),
      timestamp: new Date().toISOString(),
    };

    void response.status(normalized.statusCode).send(body);
  }

  private normalize(exception: unknown): NormalizedError {
    if (exception instanceof ZodValidationException) {
      const zodError = exception.getZodError() as ZodError;
      return {
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        message: 'Request validation failed',
        details: zodError.issues.map((issue) => ({
          path: issue.path.join('.') || '(root)',
          message: issue.message,
        })),
      };
    }

    if (exception instanceof ZodError) {
      return {
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        message: 'Request validation failed',
        details: exception.issues.map((issue) => ({
          path: issue.path.join('.') || '(root)',
          message: issue.message,
        })),
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();

      if (typeof payload === 'string') {
        return { statusCode: status, message: payload };
      }

      if (typeof payload === 'object' && payload !== null) {
        const { message, error } = payload as { message?: unknown; error?: unknown };
        const details = Array.isArray(message)
          ? message.map((item) => ({ path: '(root)', message: String(item) }))
          : undefined;

        return {
          statusCode: status,
          message:
            this.firstMessage(message) ?? (typeof error === 'string' ? error : exception.message),
          ...(details ? { details } : {}),
        };
      }

      return { statusCode: status, message: exception.message };
    }

    if (exception instanceof Error) {
      return {
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        // Never leak internal error messages to clients in production; in dev and
        // tests the message is the fastest way to the real cause.
        message:
          process.env.NODE_ENV === 'production' ? 'Internal server error' : exception.message,
      };
    }

    return { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, message: 'Internal server error' };
  }

  private firstMessage(message: unknown): string | undefined {
    if (typeof message === 'string') return message;
    if (Array.isArray(message) && message.length > 0) return String(message[0]);
    return undefined;
  }

  private readRequestId(request: FastifyRequest): string | undefined {
    const id: unknown = request.id;
    if (typeof id === 'string' && id.length > 0) return id;
    const header = request.headers['x-request-id'];
    return typeof header === 'string' && header.length > 0 ? header : undefined;
  }
}
