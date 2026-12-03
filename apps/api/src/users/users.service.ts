import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { JwtClaims } from '@supportdesk/shared';
import * as argon2 from 'argon2';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import { toPublicUser, type PublicUser } from '../auth/auth.service';
import { isUniqueViolation } from '../common/pg-errors';
import { DbService } from '../db/db.service';
import { refreshTokens, users } from '../db/schema';
import type { CreateUserInput, UpdateUserInput } from './users.dto';

@Injectable()
export class UsersService {
  constructor(private readonly dbs: DbService) {}

  list(actor: JwtClaims): Promise<PublicUser[]> {
    return this.dbs.withTenant(actor.tenantId, async (tx) =>
      (await tx.select().from(users).orderBy(asc(users.createdAt))).map(toPublicUser),
    );
  }

  assignable(actor: JwtClaims) {
    return this.dbs.withTenant(actor.tenantId, (tx) =>
      tx
        .select({ id: users.id, name: users.name, role: users.role })
        .from(users)
        .where(and(eq(users.isActive, true), ne(users.role, 'customer')))
        .orderBy(asc(users.name)),
    );
  }

  async create(actor: JwtClaims, input: CreateUserInput): Promise<PublicUser> {
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    try {
      return await this.dbs.withTenant(actor.tenantId, async (tx) => {
        const [user] = await tx
          .insert(users)
          .values({
            tenantId: actor.tenantId,
            email: input.email,
            name: input.name,
            role: input.role,
            passwordHash,
          })
          .returning();
        return toPublicUser(user);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('A user with that email already exists');
      throw err;
    }
  }

  async update(actor: JwtClaims, id: string, input: UpdateUserInput): Promise<PublicUser> {
    if (id === actor.sub && (input.isActive === false || (input.role && input.role !== 'admin'))) {
      throw new BadRequestException('You cannot deactivate yourself or remove your own admin role');
    }
    return this.dbs.withTenant(actor.tenantId, async (tx) => {
      // RLS hides other companies' users, so a foreign id is simply "not found".
      const [user] = await tx.update(users).set(input).where(eq(users.id, id)).returning();
      if (!user) throw new NotFoundException('User not found');
      if (input.isActive === false || input.role) {
        // Role or status changed: end existing sessions so the new rights apply at next login.
        await tx
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(and(eq(refreshTokens.userId, id), isNull(refreshTokens.revokedAt)));
      }
      return toPublicUser(user);
    });
  }
}
