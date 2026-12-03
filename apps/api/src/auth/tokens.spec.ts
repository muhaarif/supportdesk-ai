import { hashToken, newRefreshToken, tenantFromRefreshToken } from './tokens';

const TENANT = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';

describe('refresh tokens', () => {
  it('embeds the tenant and round-trips it', () => {
    const token = newRefreshToken(TENANT);
    expect(token.startsWith(`${TENANT}.`)).toBe(true);
    expect(tenantFromRefreshToken(token)).toBe(TENANT);
  });

  it('generates a different token each time', () => {
    expect(newRefreshToken(TENANT)).not.toBe(newRefreshToken(TENANT));
  });

  it('rejects malformed or tampered tokens', () => {
    expect(tenantFromRefreshToken(undefined)).toBeNull();
    expect(tenantFromRefreshToken('')).toBeNull();
    expect(tenantFromRefreshToken('not-a-uuid.abcdefghijabcdefghijabcdefghijabcdefghij')).toBeNull();
    expect(tenantFromRefreshToken(`${TENANT}.short`)).toBeNull();
    expect(tenantFromRefreshToken(`${TENANT}.has spaces and ' quotes and more text here!!`)).toBeNull();
  });

  it('stores only a SHA-256 hash', () => {
    const token = newRefreshToken(TENANT);
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).not.toContain(TENANT);
  });
});
