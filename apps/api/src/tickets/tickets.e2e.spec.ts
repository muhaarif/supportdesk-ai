/**
 * End-to-end ticket checks against a running API (see auth.e2e.spec.ts for how to run).
 * Covers creation, per-company numbering, RBAC, customer privacy, assignment, status rules,
 * comments/internal notes, search, filters and pagination.
 */
import { addUser, call, e2eDescribe, registerCompany, E2E_TIMEOUT_MS } from '../test/e2e-client';

jest.setTimeout(E2E_TIMEOUT_MS);

e2eDescribe('tickets (e2e)', () => {
  const run = Date.now().toString(36);
  const acmeSlug = `tk-acme-${run}`;
  const globexSlug = `tk-globex-${run}`;

  let admin: { token: string; id: string };
  let agent: { token: string; id: string };
  let agent2: { token: string; id: string };
  let alice: { token: string; id: string }; // customer
  let bob: { token: string; id: string }; // customer
  let globexAdmin: { token: string; id: string };

  let aliceTicket: { id: string; number: number };

  beforeAll(async () => {
    const acme = await registerCompany(acmeSlug, `admin@${acmeSlug}.test`);
    admin = { token: acme.accessToken, id: acme.user.id };
    agent = await addUser(admin.token, acmeSlug, `agent@${acmeSlug}.test`, 'Agnes Agent', 'agent');
    agent2 = await addUser(admin.token, acmeSlug, `agent2@${acmeSlug}.test`, 'Arno Agent', 'agent');
    alice = await addUser(admin.token, acmeSlug, `alice@${acmeSlug}.test`, 'Alice Customer', 'customer');
    bob = await addUser(admin.token, acmeSlug, `bob@${acmeSlug}.test`, 'Bob Customer', 'customer');
    const globex = await registerCompany(globexSlug, `admin@${globexSlug}.test`);
    globexAdmin = { token: globex.accessToken, id: globex.user.id };
  });

  it('lets a customer open a ticket, numbered per company', async () => {
    const res = await call('POST', '/tickets', {
      token: alice.token,
      body: { title: 'Invoice shows the wrong amount', description: 'My March invoice is doubled.', priority: 'high', category: 'billing' },
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      number: 1,
      key: 'TCK-1',
      status: 'open',
      priority: 'high',
      category: 'billing',
      createdBy: { id: alice.id, name: 'Alice Customer' },
      assignee: null,
    });
    expect(res.body.events).toEqual([]); // history hidden from customers
    aliceTicket = res.body;

    const globexFirst = await call('POST', '/tickets', {
      token: globexAdmin.token,
      body: { title: 'Globex printer jam', description: 'Paper stuck again' },
    });
    expect(globexFirst.body.number).toBe(1); // Globex has its own sequence
  });

  it('validates input', async () => {
    const res = await call('POST', '/tickets', {
      token: alice.token,
      body: { title: 'x', description: '', priority: 'whenever' },
    });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.details)).toEqual(expect.arrayContaining(['title', 'description', 'priority']));
  });

  it("keeps customers out of each other's tickets and companies out of each other's data", async () => {
    expect((await call('GET', `/tickets/${aliceTicket.id}`, { token: bob.token })).status).toBe(404);
    expect((await call('GET', `/tickets/${aliceTicket.id}`, { token: globexAdmin.token })).status).toBe(404);
    expect((await call('GET', `/tickets/${aliceTicket.id}`, { token: agent.token })).status).toBe(200);

    const bobList = await call('GET', '/tickets', { token: bob.token });
    expect(bobList.body.total).toBe(0);
    const globexList = await call('GET', '/tickets', { token: globexAdmin.token });
    expect(globexList.body.items.map((t: { title: string }) => t.title)).toEqual(['Globex printer jam']);
  });

  it('enforces assignment rules', async () => {
    // Agents may only take tickets themselves.
    const toOther = await call('PATCH', `/tickets/${aliceTicket.id}/assign`, {
      token: agent.token,
      body: { assigneeId: agent2.id },
    });
    expect(toOther.status).toBe(403);
    const self = await call('PATCH', `/tickets/${aliceTicket.id}/assign`, {
      token: agent.token,
      body: { assigneeId: agent.id },
    });
    expect(self.status).toBe(200);
    expect(self.body.assignee).toEqual({ id: agent.id, name: 'Agnes Agent' });

    // Customers cannot assign, and nobody can assign to a customer or a foreign user.
    expect(
      (await call('PATCH', `/tickets/${aliceTicket.id}/assign`, { token: alice.token, body: { assigneeId: alice.id } }))
        .status,
    ).toBe(403);
    expect(
      (await call('PATCH', `/tickets/${aliceTicket.id}/assign`, { token: admin.token, body: { assigneeId: bob.id } }))
        .status,
    ).toBe(400);
    expect(
      (
        await call('PATCH', `/tickets/${aliceTicket.id}/assign`, {
          token: admin.token,
          body: { assigneeId: globexAdmin.id },
        })
      ).status,
    ).toBe(400);

    // Admins can reassign; the history records it.
    const reassigned = await call('PATCH', `/tickets/${aliceTicket.id}/assign`, {
      token: admin.token,
      body: { assigneeId: agent2.id },
    });
    expect(reassigned.body.assignee.name).toBe('Arno Agent');
    expect(reassigned.body.events.at(-1)).toMatchObject({
      type: 'assigned',
      oldValue: 'Agnes Agent',
      newValue: 'Arno Agent',
    });
  });

  it('hides internal notes from customers and reopens a waiting ticket on customer reply', async () => {
    const note = await call('POST', `/tickets/${aliceTicket.id}/comments`, {
      token: agent2.token,
      body: { body: 'Looks like a duplicate charge in Stripe.', isInternal: true },
    });
    expect(note.status).toBe(201);
    await call('POST', `/tickets/${aliceTicket.id}/comments`, {
      token: agent2.token,
      body: { body: 'Can you send the invoice number?' },
    });
    const waiting = await call('PATCH', `/tickets/${aliceTicket.id}/status`, {
      token: agent2.token,
      body: { status: 'waiting_on_customer' },
    });
    expect(waiting.body.status).toBe('waiting_on_customer');

    const forbiddenNote = await call('POST', `/tickets/${aliceTicket.id}/comments`, {
      token: alice.token,
      body: { body: 'sneaky', isInternal: true },
    });
    expect(forbiddenNote.status).toBe(403);

    const replied = await call('POST', `/tickets/${aliceTicket.id}/comments`, {
      token: alice.token,
      body: { body: 'It is INV-2031.' },
    });
    expect(replied.status).toBe(201);

    const asAlice = await call('GET', `/tickets/${aliceTicket.id}`, { token: alice.token });
    expect(asAlice.body.status).toBe('in_progress');
    expect(asAlice.body.comments.map((c: { body: string }) => c.body)).toEqual([
      'Can you send the invoice number?',
      'It is INV-2031.',
    ]);

    const asAgent = await call('GET', `/tickets/${aliceTicket.id}/comments`, { token: agent2.token });
    expect(asAgent.body).toHaveLength(3);
    expect(asAgent.body[0]).toMatchObject({ isInternal: true, author: { name: 'Arno Agent', role: 'agent' } });
  });

  it('enforces the status workflow and who may change status', async () => {
    expect(
      (await call('PATCH', `/tickets/${aliceTicket.id}/status`, { token: alice.token, body: { status: 'resolved' } }))
        .status,
    ).toBe(403);
    expect(
      (await call('PATCH', `/tickets/${aliceTicket.id}/status`, { token: agent2.token, body: { status: 'resolved' } }))
        .status,
    ).toBe(200);
    const closed = await call('PATCH', `/tickets/${aliceTicket.id}/status`, {
      token: alice.token,
      body: { status: 'closed' },
    });
    expect(closed.status).toBe(200);
    // closed -> resolved is not a valid transition
    const invalid = await call('PATCH', `/tickets/${aliceTicket.id}/status`, {
      token: admin.token,
      body: { status: 'resolved' },
    });
    expect(invalid.status).toBe(400);
    // customers cannot edit ticket fields
    expect(
      (await call('PATCH', `/tickets/${aliceTicket.id}`, { token: alice.token, body: { priority: 'urgent' } })).status,
    ).toBe(403);
  });

  describe('search, filters and pagination', () => {
    beforeAll(async () => {
      const make = (token: string, title: string, description: string, priority = 'medium') =>
        call('POST', '/tickets', { token, body: { title, description, priority } });
      await make(bob.token, 'Cannot reset password', 'The reset email never arrives', 'urgent');
      await make(bob.token, 'Dark mode request', 'Please add a dark theme', 'low');
      await make(agent.token, 'Server outage in EU region', 'Customers report 502 errors', 'urgent');
      for (let i = 1; i <= 5; i++) await make(agent.token, `Bulk ticket ${i}`, 'Filler for pagination');
      const unassigned = await call('GET', '/tickets?q=outage', { token: admin.token });
      await call('PATCH', `/tickets/${unassigned.body.items[0].id}/assign`, {
        token: agent.token,
        body: { assigneeId: agent.id },
      });
    });

    const titles = (res: { body: { items: { title: string }[] } }) => res.body.items.map((t) => t.title);

    it('finds tickets by stemmed full-text, partial title and ticket number', async () => {
      expect(titles(await call('GET', '/tickets?q=arrive', { token: admin.token }))).toEqual(['Cannot reset password']);
      expect(titles(await call('GET', '/tickets?q=outa', { token: admin.token }))).toEqual(['Server outage in EU region']);
      expect(titles(await call('GET', '/tickets?q=TCK-1', { token: admin.token }))).toEqual([
        'Invoice shows the wrong amount',
      ]);
      // a customer's search never reaches other people's tickets
      expect(titles(await call('GET', '/tickets?q=outage', { token: bob.token }))).toEqual([]);
    });

    it('filters by status, priority and assignee, and sorts by priority', async () => {
      const urgent = await call('GET', '/tickets?priority=urgent', { token: admin.token });
      expect(titles(urgent).sort()).toEqual(['Cannot reset password', 'Server outage in EU region']);

      const closed = await call('GET', '/tickets?status=closed', { token: admin.token });
      expect(titles(closed)).toEqual(['Invoice shows the wrong amount']);

      const mine = await call('GET', '/tickets?assignee=me', { token: agent.token });
      expect(titles(mine)).toEqual(['Server outage in EU region']);

      const byPriority = await call('GET', '/tickets?sort=priority&pageSize=3', { token: admin.token });
      expect(byPriority.body.items.map((t: { priority: string }) => t.priority)).toEqual(['urgent', 'urgent', 'high']);

      expect((await call('GET', '/tickets?status=nonsense', { token: admin.token })).status).toBe(400);
    });

    it('paginates with a total count', async () => {
      const p1 = await call('GET', '/tickets?pageSize=4&page=1', { token: admin.token });
      const p3 = await call('GET', '/tickets?pageSize=4&page=3', { token: admin.token });
      expect(p1.body.total).toBe(9);
      expect(p1.body.items).toHaveLength(4);
      expect(p3.body.items).toHaveLength(1);
      expect(titles(p3)).toEqual(['Invoice shows the wrong amount']); // oldest is last when sorted newest-first
    });
  });
});
