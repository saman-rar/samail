import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import type { FastifyRequest } from 'fastify';

import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { AuditService } from './audit.service';

const AUDITED_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

type AuditedRequest = FastifyRequest & {
  user?: AuthenticatedUser;
  routeOptions?: { url?: string };
};

/**
 * Records every successful mutating request. The body is deliberately not
 * captured: audit rows must never become a shadow copy of secrets.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<AuditedRequest>();

    if (!AUDITED_METHODS.has(request.method)) return next.handle();

    const route = request.routeOptions?.url ?? request.url.split('?')[0];
    const params = request.params as Record<string, string | undefined>;
    const projectId = this.projectIdFrom(request, params);

    return next.handle().pipe(
      tap(() => {
        void this.audit.record({
          actor: request.user ?? null,
          action: `${request.method} ${route}`,
          targetType: Object.keys(params)[0] ?? null,
          targetId: params.id ?? null,
          projectId,
          ip: request.ip,
        });
      }),
    );
  }

  private projectIdFrom(
    request: AuditedRequest,
    params: Record<string, string | undefined>,
  ): string | null {
    if (params.projectId) return params.projectId;

    const body = request.body as { projectId?: unknown } | undefined;
    if (body && typeof body.projectId === 'string') return body.projectId;

    return null;
  }
}
