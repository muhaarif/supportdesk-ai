import { createHash, randomBytes } from 'node:crypto';
import { isUuid } from '../common/uuid';

export const REFRESH_COOKIE = 'sd_refresh';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';
export const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Refresh tokens look like `<tenantId>.<random>`. The tenant prefix lets /auth/refresh
 * open a tenant-scoped (RLS) transaction before it can look the token up.
 * Only a SHA-256 hash of the whole token is stored.
 */
export function newRefreshToken(tenantId: string): string {
  return `${tenantId}.${randomBytes(32).toString('base64url')}`;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Returns the tenant id from a well-formed refresh token, or null. */
export function tenantFromRefreshToken(token: unknown): string | null {
  if (typeof token !== 'string' || token.length > 200) return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const tenantId = token.slice(0, dot);
  const secret = token.slice(dot + 1);
  if (!isUuid(tenantId) || !/^[A-Za-z0-9_-]{40,}$/.test(secret)) return null;
  return tenantId;
}
