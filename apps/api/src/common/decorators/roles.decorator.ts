import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '@mailstack/contracts';

export const ROLES_KEY = 'roles';

/** Restricts a route to the given dashboard roles. */
export const Roles = (...roles: UserRole[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);
