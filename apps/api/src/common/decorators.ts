import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { JwtClaims, Role } from '@supportdesk/shared';

export const IS_PUBLIC_KEY = 'isPublic';
/** Skips the JWT check (login, register, refresh, health). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const ROLES_KEY = 'roles';
/** Restricts a route or controller to the listed roles. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

/** The verified JWT claims of the caller; tenantId here is the only trusted tenant source. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): JwtClaims => ctx.switchToHttp().getRequest().user,
);
