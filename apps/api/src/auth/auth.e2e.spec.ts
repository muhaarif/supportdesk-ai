/**
 * End-to-end auth, RBAC and tenant-isolation checks against a running API.
 * Skipped unless E2E_BASE_URL is set, e.g.:
 *   docker build -f infra/docker/api.Dockerfile --target test -t supportdesk-api-test .
 *   docker run --rm --network supportdesk-ai_default -e E2E_BASE_URL=http://api:3000 supportdesk-api-test
 */
import { call, e2eDescribe as suite, type Res, E2E_TIMEOUT_MS } from '../test/e2e-client';

// Real HTTP calls plus argon2 password hashing: allow more than Jest's 5 s default.
jest.setTimeout(E2E_TIMEOUT_MS);

suite('auth, RBAC and tenant isolation (e2e)', () => {
  const run = Date.now().toString(36);
  const password = 'correct-horse-battery';
  const acme = { slug: `acme-${run}`, email: `ada@acme-${run}.test` };
  const globex = { slug: `globex-${run}`, email: `gil@globex-${run}.test` };
  let acmeAdmin: Res;
  let globexAdmin: Res;

  beforeAll(async () => {
    acmeAdmin = await call('POST', '/auth/register-tenant', {
      body: { companyName: 'Acme', slug: acme.slug, adminName: 'Ada', email: acme.email, password },
    });
    globexAdmin = await call('POST', '/auth/register-tenant', {
      body: { companyName: 'Globex', slug: globex.slug, adminName: 'Gil', email: globex.email, password },
    });
  });

  it('registers a company with an admin and sets an httpOnly refresh cookie', () => {
    expect(acmeAdmin.status).toBe(201);
    expect(acmeAdmin.body.user).toMatchObject({ email: acme.email, role: 'admin' });
    expect(acmeAdmin.body.tenant.slug).toBe(acme.slug);
    expect(acmeAdmin.body.user.passwordHash).toBeUndefined();
    expect(acmeAdmin.cookie).toBeDefined();
  });

  it('rejects a duplicate company slug and invalid input', async () => {
    const dup = await call('POST', '/auth/register-tenant', {
      body: { companyName: 'Duplicate Co', slug: acme.slug, adminName: 'Dee', email: 'dee@dup.test', password },
    });
    expect(dup.status).toBe(409);
    const bad = await call('POST', '/auth/register-tenant', {
      body: { companyName: 'X', slug: 'Bad Slug!', adminName: 'X', email: 'nope', password: '123' },
    });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.details)).toEqual(expect.arrayContaining(['slug', 'email', 'password']));
  });

  it('logs in only with the right company, email and password', async () => {
    const ok = await call('POST', '/auth/login', {
      body: { tenantSlug: acme.slug, email: acme.email, password },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toEqual(expect.any(String));

    const wrongPassword = await call('POST', '/auth/login', {
      body: { tenantSlug: acme.slug, email: acme.email, password: 'wrong-password' },
    });
    const wrongCompany = await call('POST', '/auth/login', {
      body: { tenantSlug: globex.slug, email: acme.email, password },
    });
    expect(wrongPassword.status).toBe(401);
    expect(wrongCompany.status).toBe(401);
    expect(wrongPassword.body.message).toBe(wrongCompany.body.message);
  });

  it('rate-limits repeated failed logins', async () => {
    const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
    const attempt = () =>
      call('POST', '/auth/login', {
        ip,
        body: { tenantSlug: acme.slug, email: acme.email, password: 'wrong-password' },
      });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await attempt()).status);
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[5]).toBe(429);
  });

  it('returns the caller from /auth/me and rejects missing tokens', async () => {
    const me = await call('GET', '/auth/me', { token: acmeAdmin.body.accessToken });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ user: { email: acme.email }, tenant: { slug: acme.slug } });
    expect((await call('GET', '/auth/me')).status).toBe(401);
    expect((await call('GET', '/auth/me', { token: 'not.a.jwt' })).status).toBe(401);
  });

  it('rotates refresh tokens and revokes the family when an old one is reused', async () => {
    const login = await call('POST', '/auth/login', {
      body: { tenantSlug: acme.slug, email: acme.email, password },
    });
    const first = await call('POST', '/auth/refresh', { cookie: login.cookie });
    expect(first.status).toBe(200);
    expect(first.cookie).toBeDefined();
    expect(first.cookie).not.toBe(login.cookie);

    // Replaying the already-used cookie is treated as theft...
    const replay = await call('POST', '/auth/refresh', { cookie: login.cookie });
    expect(replay.status).toBe(401);
    // ...and the newest token in that family stops working too.
    const afterReplay = await call('POST', '/auth/refresh', { cookie: first.cookie });
    expect(afterReplay.status).toBe(401);
  });

  it('logout revokes the refresh token', async () => {
    const login = await call('POST', '/auth/login', {
      body: { tenantSlug: acme.slug, email: acme.email, password },
    });
    expect((await call('POST', '/auth/logout', { cookie: login.cookie })).status).toBe(204);
    expect((await call('POST', '/auth/refresh', { cookie: login.cookie })).status).toBe(401);
  });

  describe('users and roles', () => {
    let agentId: string;
    let agentToken: string;

    beforeAll(async () => {
      const created = await call('POST', '/users', {
        token: acmeAdmin.body.accessToken,
        body: { email: `sam@acme-${run}.test`, name: 'Sam', role: 'agent', password },
      });
      agentId = created.body.id;
      const login = await call('POST', '/auth/login', {
        body: { tenantSlug: acme.slug, email: `sam@acme-${run}.test`, password },
      });
      agentToken = login.body.accessToken;
    });

    it('lets an admin create and list users in their own company only', async () => {
      expect(agentId).toEqual(expect.any(String));
      const list = await call('GET', '/users', { token: acmeAdmin.body.accessToken });
      expect(list.status).toBe(200);
      const emails = list.body.map((u: { email: string }) => u.email);
      expect(emails).toEqual(expect.arrayContaining([acme.email, `sam@acme-${run}.test`]));
      expect(emails).not.toContain(globex.email);
    });

    it('forbids agents from managing users', async () => {
      expect((await call('GET', '/users', { token: agentToken })).status).toBe(403);
      const create = await call('POST', '/users', {
        token: agentToken,
        body: { email: 'evil@acme.test', name: 'E', role: 'admin', password },
      });
      expect(create.status).toBe(403);
    });

    it("hides one company's users from another company's admin", async () => {
      const patch = await call('PATCH', `/users/${agentId}`, {
        token: globexAdmin.body.accessToken,
        body: { role: 'admin' },
      });
      expect(patch.status).toBe(404);
    });

    it('stops an admin from locking themselves out', async () => {
      const self = await call('PATCH', `/users/${acmeAdmin.body.user.id}`, {
        token: acmeAdmin.body.accessToken,
        body: { isActive: false },
      });
      expect(self.status).toBe(400);
    });

    it('blocks login for a deactivated user', async () => {
      const off = await call('PATCH', `/users/${agentId}`, {
        token: acmeAdmin.body.accessToken,
        body: { isActive: false },
      });
      expect(off.status).toBe(200);
      const login = await call('POST', '/auth/login', {
        body: { tenantSlug: acme.slug, email: `sam@acme-${run}.test`, password },
      });
      expect(login.status).toBe(401);
    });
  });
});
