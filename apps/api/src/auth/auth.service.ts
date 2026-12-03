import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { JwtClaims } from '@supportdesk/shared';
import * as argon2 from 'argon2';
import { and, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { isUniqueViolation } from '../common/pg-errors';
import { RateLimitService } from '../common/rate-limit.service';
import { Db, DbService } from '../db/db.service';
import { refreshTokens, tenants, users } from '../db/schema';
import type { LoginInput, RegisterTenantInput } from './auth.dto';
import { hashToken, newRefreshToken, REFRESH_TTL_MS, tenantFromRefreshToken } from './tokens';

type UserRow = typeof users.$inferSelect;
type TenantRow = typeof tenants.$inferSelect;

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRow['role'];
  isActive: boolean;
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  user: PublicUser;
  tenant: { id: string; name: string; slug: string };
}

const INVALID_LOGIN = 'Invalid company, email or password';
const LOGIN_LIMIT = 5;
const LOGIN_WINDOW_SEC = 60;
const REGISTER_LIMIT = 10;
const REGISTER_WINDOW_SEC = 3600;

export function toPublicUser(u: UserRow): PublicUser {
  return { id: u.id, email: u.email, name: u.name, role: u.role, isActive: u.isActive };
}

const publicTenant = (t: TenantRow) => ({ id: t.id, name: t.name, slug: t.slug });

@Injectable()
export class AuthService implements OnModuleInit {
  /** Verified against when the user does not exist, so timing does not reveal valid emails. */
  private dummyHash = '';

  constructor(
    private readonly dbs: DbService,
    private readonly jwt: JwtService,
    private readonly rateLimit: RateLimitService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.dummyHash = await argon2.hash(randomUUID());
  }

  async registerTenant(input: RegisterTenantInput, ip: string): Promise<Session> {
    // Sign-up is public, so cap it per IP to stop scripted mass registration.
    await this.rateLimit.consume(`register:${ip}`, REGISTER_LIMIT, REGISTER_WINDOW_SEC);
    const tenantId = randomUUID();
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    try {
      return await this.dbs.withTenant(tenantId, async (tx) => {
        const [tenant] = await tx
          .insert(tenants)
          .values({ id: tenantId, name: input.companyName, slug: input.slug })
          .returning();
        const [user] = await tx
          .insert(users)
          .values({
            tenantId,
            email: input.email,
            passwordHash,
            name: input.adminName,
            role: 'admin',
          })
          .returning();
        return this.issueSession(tx, user, tenant);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('That company slug is already taken');
      throw err;
    }
  }

  async login(input: LoginInput, ip: string): Promise<Session> {
    const limitKey = `login:${ip}:${input.tenantSlug}:${input.email}`;
    await this.rateLimit.consume(limitKey, LOGIN_LIMIT, LOGIN_WINDOW_SEC);

    const [tenant] = await this.dbs.db
      .select()
      .from(tenants)
      .where(eq(tenants.slug, input.tenantSlug))
      .limit(1);
    if (!tenant) {
      await argon2.verify(this.dummyHash, input.password).catch(() => false);
      throw new UnauthorizedException(INVALID_LOGIN);
    }

    const session = await this.dbs.withTenant(tenant.id, async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.email, input.email)).limit(1);
      const valid = await argon2
        .verify(user?.passwordHash ?? this.dummyHash, input.password)
        .catch(() => false);
      if (!user || !valid || !user.isActive) return null;
      return this.issueSession(tx, user, tenant);
    });
    if (!session) throw new UnauthorizedException(INVALID_LOGIN);

    await this.rateLimit.reset(limitKey);
    return session;
  }

  /**
   * Rotates a refresh token. Each token works once; presenting an already-used token
   * means it was stolen or replayed, so the whole token family is revoked.
   */
  async refresh(token: unknown): Promise<Session> {
    const tenantId = tenantFromRefreshToken(token);
    if (!tenantId) throw new UnauthorizedException('Missing or malformed refresh token');

    const result = await this.dbs.withTenant(tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, hashToken(token as string)))
        .limit(1);
      if (!row) return { error: 'Invalid refresh token' } as const;

      if (row.revokedAt) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(and(eq(refreshTokens.familyId, row.familyId), isNull(refreshTokens.revokedAt)));
        return { error: 'Refresh token reuse detected; please log in again' } as const;
      }
      if (row.expiresAt.getTime() <= Date.now()) return { error: 'Refresh token expired' } as const;

      const [user] = await tx.select().from(users).where(eq(users.id, row.userId)).limit(1);
      if (!user || !user.isActive) return { error: 'Account is disabled' } as const;

      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(eq(refreshTokens.id, row.id));
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
      return { session: await this.issueSession(tx, user, tenant, row.familyId) };
    });

    // Throw only after commit, so a reuse-triggered family revocation is kept.
    if ('error' in result) throw new UnauthorizedException(result.error);
    return result.session;
  }

  async logout(token: unknown): Promise<void> {
    const tenantId = tenantFromRefreshToken(token);
    if (!tenantId) return;
    await this.dbs.withTenant(tenantId, (tx) =>
      tx
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(
          and(eq(refreshTokens.tokenHash, hashToken(token as string)), isNull(refreshTokens.revokedAt)),
        ),
    );
  }

  async me(claims: JwtClaims) {
    return this.dbs.withTenant(claims.tenantId, async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, claims.sub)).limit(1);
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, claims.tenantId)).limit(1);
      if (!user || !tenant || !user.isActive) throw new NotFoundException('User not found');
      return { user: toPublicUser(user), tenant: publicTenant(tenant) };
    });
  }

  private async issueSession(
    tx: Db,
    user: UserRow,
    tenant: TenantRow,
    familyId: string = randomUUID(),
  ): Promise<Session> {
    const refreshToken = newRefreshToken(user.tenantId);
    const refreshExpiresAt = new Date(Date.now() + REFRESH_TTL_MS);
    await tx.insert(refreshTokens).values({
      tenantId: user.tenantId,
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      familyId,
      expiresAt: refreshExpiresAt,
    });
    const claims: JwtClaims = { sub: user.id, tenantId: user.tenantId, role: user.role };
    const accessToken = await this.jwt.signAsync(claims);
    return {
      accessToken,
      refreshToken,
      refreshExpiresAt,
      user: toPublicUser(user),
      tenant: publicTenant(tenant),
    };
  }
}
