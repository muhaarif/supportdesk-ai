/** Tiny HTTP client for e2e specs that run against a live API (E2E_BASE_URL). */
export const E2E_BASE = process.env.E2E_BASE_URL;
export const e2eDescribe = E2E_BASE ? describe : describe.skip;

/**
 * Per-test and per-hook timeout for e2e specs. Setup hooks create companies and users (argon2
 * hashing) while other suites run in parallel; on a cold first run of a fresh clone that can take
 * well over Jest's 5 s default, so allow two minutes.
 */
export const E2E_TIMEOUT_MS = 120_000;

/** An address from 198.18.0.0/15, the range reserved for benchmark/test traffic. */
export const randomTestIp = () =>
  `198.${18 + Math.floor(Math.random() * 2)}.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;

export interface Res<T = any> {
  status: number;
  body: T;
  /** `sd_refresh=<token>` when the response set a non-empty refresh cookie. */
  cookie?: string;
}

export async function call<T = any>(
  method: string,
  path: string,
  opts: { body?: unknown; token?: string; cookie?: string; ip?: string } = {},
): Promise<Res<T>> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.cookie) headers.cookie = opts.cookie;
  // Each call gets its own test-network IP unless one is given, so repeated test runs don't trip
  // the per-IP limits (requests per minute, registrations per hour) meant for real clients.
  headers['x-forwarded-for'] = opts.ip ?? randomTestIp();
  const res = await fetch(`${E2E_BASE}/api/v1${path}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  const setCookie = res.headers.getSetCookie().find((c) => c.startsWith('sd_refresh='));
  const cookieValue = setCookie?.split(';')[0];
  return {
    status: res.status,
    body: text ? JSON.parse(text) : undefined,
    cookie: cookieValue && cookieValue !== 'sd_refresh=' ? cookieValue : undefined,
  };
}

export const PASSWORD = 'correct-horse-battery';

/** Registers a company and returns its admin's session body ({ accessToken, user, tenant }). */
export async function registerCompany(slug: string, adminEmail: string) {
  const res = await call('POST', '/auth/register-tenant', {
    body: { companyName: `Company ${slug}`, slug, adminName: 'Admin', email: adminEmail, password: PASSWORD },
  });
  if (res.status !== 201) throw new Error(`register ${slug} failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as { accessToken: string; user: { id: string }; tenant: { id: string; slug: string } };
}

/** Creates a user via the admin API and logs them in; returns { id, token }. */
export async function addUser(
  adminToken: string,
  slug: string,
  email: string,
  name: string,
  role: 'admin' | 'agent' | 'customer',
) {
  const created = await call('POST', '/users', {
    token: adminToken,
    body: { email, name, role, password: PASSWORD },
  });
  if (created.status !== 201) throw new Error(`create ${email} failed: ${created.status}`);
  const login = await call('POST', '/auth/login', { body: { tenantSlug: slug, email, password: PASSWORD } });
  return { id: created.body.id as string, token: login.body.accessToken as string };
}
