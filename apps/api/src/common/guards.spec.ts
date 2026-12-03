import 'reflect-metadata';
import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { JwtClaims, Role } from '@supportdesk/shared';
import { IS_PUBLIC_KEY, ROLES_KEY } from './decorators';
import { JwtAuthGuard, RolesGuard } from './guards';

const SECRET = 'test-secret-that-is-at-least-32-characters';
const claims: JwtClaims = {
  sub: '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90',
  tenantId: '11111111-1111-4111-8111-111111111111',
  role: 'agent',
};

function ctx(req: Record<string, unknown>, meta: Record<string, unknown> = {}) {
  const handler = () => undefined;
  Reflect.defineMetadata(IS_PUBLIC_KEY, meta[IS_PUBLIC_KEY], handler);
  Reflect.defineMetadata(ROLES_KEY, meta[ROLES_KEY], handler);
  return {
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('JwtAuthGuard', () => {
  const jwt = new JwtService({ secret: SECRET, signOptions: { expiresIn: '5m' } });
  const guard = new JwtAuthGuard(jwt, new Reflector());

  it('lets @Public() routes through without a token', async () => {
    await expect(guard.canActivate(ctx({ headers: {} }, { [IS_PUBLIC_KEY]: true }))).resolves.toBe(true);
  });

  it('rejects a request with no token', async () => {
    await expect(guard.canActivate(ctx({ headers: {} }))).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a token signed with another secret', async () => {
    const forged = await new JwtService({ secret: 'x'.repeat(40) }).signAsync(claims);
    const req = { headers: { authorization: `Bearer ${forged}` } };
    await expect(guard.canActivate(ctx(req))).rejects.toThrow(UnauthorizedException);
  });

  it('accepts a valid token and exposes only the expected claims', async () => {
    const token = await jwt.signAsync({ ...claims, extra: 'ignored' });
    const req: Record<string, unknown> = { headers: { authorization: `Bearer ${token}` } };
    await expect(guard.canActivate(ctx(req))).resolves.toBe(true);
    expect(req.user).toEqual(claims);
  });

  it('rejects a token with an unknown role', async () => {
    const token = await jwt.signAsync({ ...claims, role: 'superuser' });
    const req = { headers: { authorization: `Bearer ${token}` } };
    await expect(guard.canActivate(ctx(req))).rejects.toThrow(UnauthorizedException);
  });
});

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());
  const as = (role: Role, allowed?: Role[]) => ctx({ user: { ...claims, role } }, { [ROLES_KEY]: allowed });

  it('allows any signed-in role when no @Roles is set', () => {
    expect(guard.canActivate(as('customer'))).toBe(true);
  });

  it('allows a listed role', () => {
    expect(guard.canActivate(as('admin', ['admin']))).toBe(true);
  });

  it('forbids a role that is not listed', () => {
    expect(() => guard.canActivate(as('agent', ['admin']))).toThrow(ForbiddenException);
  });
});
