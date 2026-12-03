/**
 * End-to-end checks of API hardening: security headers and sign-up rate limiting.
 * Runs against a live API like the other e2e specs (E2E_BASE_URL).
 */
import { call, e2eDescribe, E2E_BASE, PASSWORD, randomTestIp, E2E_TIMEOUT_MS } from '../test/e2e-client';

jest.setTimeout(E2E_TIMEOUT_MS);

e2eDescribe('API hardening (e2e)', () => {
  it('sends security headers and hides the server framework', async () => {
    const res = await fetch(`${E2E_BASE}/api/v1/health`);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('refuses request bodies over 200 kB', async () => {
    const res = await call('POST', '/auth/login', {
      body: { tenantSlug: 'acme', email: 'a@acme.test', password: 'x'.repeat(250_000) },
    });
    expect(res.status).toBe(413);
  });

  it('limits company sign-ups to 10 per IP per hour', async () => {
    const ip = randomTestIp();
    const slug = `rl-${Date.now().toString(36)}`;
    const register = (i: number) =>
      call('POST', '/auth/register-tenant', {
        ip,
        body: { companyName: 'Rate Limit Co', slug, adminName: 'R', email: `r${i}@rl.test`, password: PASSWORD },
      });

    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await register(i)).status);
    // The first creates the company, the next 9 are duplicates, the 11th is refused before any work.
    expect(statuses[0]).toBe(201);
    expect(statuses.slice(1, 10).every((s) => s === 409)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
