/**
 * End-to-end dashboard checks against a running API (see auth.e2e.spec.ts).
 */
import { addUser, call, e2eDescribe, registerCompany, E2E_TIMEOUT_MS } from '../test/e2e-client';

jest.setTimeout(E2E_TIMEOUT_MS);

e2eDescribe('dashboard (e2e)', () => {
  const run = Date.now().toString(36);
  const slug = `db-acme-${run}`;
  let admin: string;
  let agentA: { token: string; id: string };
  let agentB: { token: string; id: string };
  let customer: { token: string; id: string };
  let other: string;

  const stats = (token: string) => call('GET', '/dashboard/stats?refresh=true', { token });

  beforeAll(async () => {
    admin = (await registerCompany(slug, `admin@${slug}.test`)).accessToken;
    agentA = await addUser(admin, slug, `a@${slug}.test`, 'Agent A', 'agent');
    agentB = await addUser(admin, slug, `b@${slug}.test`, 'Agent B', 'agent');
    customer = await addUser(admin, slug, `c@${slug}.test`, 'Cara Customer', 'customer');
    other = (await registerCompany(`db-globex-${run}`, `admin@db-globex-${run}.test`)).accessToken;

    const make = async (title: string, priority: string) =>
      (await call('POST', '/tickets', { token: customer.token, body: { title, description: 'x', priority } })).body.id as string;

    const t1 = await make('Urgent outage', 'urgent');
    const t2 = await make('High billing issue', 'high');
    const t3 = await make('Low question', 'low');
    await make('Unassigned medium', 'medium');

    await call('PATCH', `/tickets/${t1}/assign`, { token: agentA.token, body: { assigneeId: agentA.id } });
    await call('PATCH', `/tickets/${t2}/assign`, { token: agentA.token, body: { assigneeId: agentA.id } });
    await call('PATCH', `/tickets/${t3}/assign`, { token: agentB.token, body: { assigneeId: agentB.id } });

    // First responses (internal notes don't count), one resolution, one overdue.
    await call('POST', `/tickets/${t1}/comments`, { token: agentA.token, body: { body: 'note', isInternal: true } });
    await call('POST', `/tickets/${t1}/comments`, { token: agentA.token, body: { body: 'On it' } });
    await call('POST', `/tickets/${t3}/comments`, { token: agentB.token, body: { body: 'Answer' } });
    await call('PATCH', `/tickets/${t3}/status`, { token: agentB.token, body: { status: 'resolved' } });
    await call('PATCH', `/tickets/${t2}`, { token: admin, body: { dueAt: '2020-01-01T00:00:00Z' } });

    // Noise in another company that must not be counted.
    await call('POST', '/tickets', { token: other, body: { title: 'Globex ticket', description: 'x', priority: 'urgent' } });
  });

  it('gives admins company-wide KPIs', async () => {
    const res = await stats(admin);
    expect(res.status).toBe(200);
    expect(res.body.scope).toBe('company');
    expect(res.body.kpis).toMatchObject({
      open: 3,
      unassigned: 1,
      overdue: 1,
      urgent: 1,
      createdLast30Days: 4,
      total: 4,
    });
    expect(res.body.kpis.avgFirstResponseHours).toEqual(expect.any(Number));
    expect(res.body.kpis.avgResolutionHours).toEqual(expect.any(Number));
  });

  it('breaks tickets down by status, priority and day', async () => {
    const { body } = await stats(admin);
    const byStatus = Object.fromEntries(body.byStatus.map((s: { status: string; count: number }) => [s.status, s.count]));
    expect(byStatus).toEqual({ open: 3, in_progress: 0, waiting_on_customer: 0, resolved: 1, closed: 0 });
    const byPriority = Object.fromEntries(
      body.openByPriority.map((p: { priority: string; count: number }) => [p.priority, p.count]),
    );
    expect(byPriority).toEqual({ urgent: 1, high: 1, medium: 1, low: 0 }); // the low one is resolved
    expect(body.perDay).toHaveLength(30);
    const today = body.perDay.at(-1);
    expect(today).toMatchObject({ created: 4, resolved: 1 });
  });

  it('shows team workload, AI usage and KB counts to admins', async () => {
    const { body } = await stats(admin);
    const a = body.agents.find((x: { name: string }) => x.name === 'Agent A');
    const b = body.agents.find((x: { name: string }) => x.name === 'Agent B');
    expect(a).toMatchObject({ open: 2, highPriority: 2, resolvedLast30Days: 0 });
    expect(b).toMatchObject({ open: 0, resolvedLast30Days: 1 });
    expect(body.ai).toMatchObject({ tokensToday: 0, summariesLast30Days: 0 });
    expect(body.kb).toEqual({ published: 0, drafts: 0 });
  });

  it("scopes an agent's dashboard to their own queue", async () => {
    const res = await stats(agentA.token);
    expect(res.body.scope).toBe('mine');
    expect(res.body.kpis).toMatchObject({ open: 2, urgent: 1, overdue: 1, total: 2 });
    expect(res.body.agents).toBeUndefined();
    expect(res.body.ai).toBeUndefined();
  });

  it('is cached briefly and hidden from customers', async () => {
    await stats(admin);
    const cached = await call('GET', '/dashboard/stats', { token: admin });
    expect(cached.body.cached).toBe(true);
    expect((await call('GET', '/dashboard/stats', { token: customer.token })).status).toBe(403);
  });

  it("does not mix in another company's tickets", async () => {
    const { body } = await stats(other);
    expect(body.kpis).toMatchObject({ open: 1, urgent: 1, total: 1 });
  });
});
