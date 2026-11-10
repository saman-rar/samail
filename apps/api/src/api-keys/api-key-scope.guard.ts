import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiKeyScope } from '@mailstack/contracts';

import { hasScopes } from './api-key.crypto';
import { SCOPES_KEY } from './api-key.decorators';
import type { ApiKeyRequest } from './api-key.decorators';

/** Enforces `@RequireScopes(...)`; runs after `ApiKeyGuard`. */
@Injectable()
export class ApiKeyScopeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<ApiKeyScope[]>(SCOPES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest<ApiKeyRequest>();
    const granted = request.apiKey?.scopes ?? [];

    if (!hasScopes(granted, required)) {
      throw new ForbiddenException(`API key is missing the required scope: ${required.join(', ')}`);
    }

    return true;
  }
}
