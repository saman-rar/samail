import { createParamDecorator, SetMetadata } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { ApiKeyScope } from '@mailstack/contracts';
import type { FastifyRequest } from 'fastify';

export const SCOPES_KEY = 'apiKeyScopes';
export const API_KEY_AUTH = 'apiKeyAuth';

/** Declares the scopes an external API route requires. */
export const RequireScopes = (...scopes: ApiKeyScope[]): MethodDecorator & ClassDecorator =>
  SetMetadata(SCOPES_KEY, scopes);

/** Marks a route as authenticated by `x-api-key` instead of a bearer token. */
export const UseApiKeyAuth = (): MethodDecorator & ClassDecorator =>
  SetMetadata(API_KEY_AUTH, true);

export interface AuthenticatedApiKey {
  id: string;
  projectId: string;
  scopes: string[];
}

export type ApiKeyRequest = FastifyRequest & { apiKey?: AuthenticatedApiKey };

export const CurrentApiKey = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedApiKey => {
    const request = context.switchToHttp().getRequest<ApiKeyRequest>();
    if (!request.apiKey) {
      throw new Error('CurrentApiKey used on a route without ApiKeyGuard');
    }
    return request.apiKey;
  },
);
