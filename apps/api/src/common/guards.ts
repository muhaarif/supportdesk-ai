import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { RoleSchema, type JwtClaims, type Role } from '@supportdesk/shared';
import type { Request } from 'express';
import { IS_PUBLIC_KEY, ROLES_KEY } from './decorators';
import { RateLimitService } from './rate-limit.service';
import { isUuid } from './uuid';

type AuthedRequest = Request & { user?: JwtClaims };

/**
 * Global guard, runs first: caps requests per client IP per minute across the whole API
 * (RATE_LIMIT_PER_MINUTE, default 1200), so one client can't flood it.
 */
@Injectable()
export class IpRateLimitGuard implements CanActivate {
  private readonly limit: number;

  constructor(
    private readonly rateLimit: RateLimitService,
    config: ConfigService,
  ) {
    this.limit = config.get<number>('RATE_LIMIT_PER_MINUTE') ?? 1200;
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    await this.rateLimit.consume(`ip:${req.ip}`, this.limit, 60);
    return true;
  }
}

/** Global guard: every route needs a valid Bearer access token unless marked @Public(). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException('Missing access token');

    let claims: Partial<JwtClaims>;
    try {
      claims = await this.jwt.verifyAsync<JwtClaims>(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
    const role = RoleSchema.safeParse(claims.role);
    if (!isUuid(claims.sub) || !isUuid(claims.tenantId) || !role.success) {
      throw new UnauthorizedException('Malformed access token');
    }
    req.user = { sub: claims.sub, tenantId: claims.tenantId, role: role.data };
    return true;
  }
}

/** Global guard: enforces @Roles(...) after JwtAuthGuard has set req.user. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;
    const user = ctx.switchToHttp().getRequest<AuthedRequest>().user;
    if (!user || !roles.includes(user.role)) {
      throw new ForbiddenException('Your role does not allow this action');
    }
    return true;
  }
}
