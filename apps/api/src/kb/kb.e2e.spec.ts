/**
 * End-to-end knowledge base checks against a running API + worker (see auth.e2e.spec.ts).
 * Publishing queues an embedding job; the worker chunks and embeds the article into pgvector.
 */
import { addUser, call, e2eDescribe, registerCompany, E2E_TIMEOUT_MS } from '../test/e2e-client';

jest.setTimeout(E2E_TIMEOUT_MS);

/** Polls an article until the worker has finished indexing it. */
async function waitIndexed(token: string, id: string, timeoutMs = 30_000) {
  const start = Date.now();
  for (;;) {
    const res = await call('GET', `/kb/articles/${id}`, { token });
    if (res.body.embeddingStatus === 'ready' || res.body.embeddingStatus === 'failed') return res.body;
    if (Date.now() - start > timeoutMs) throw new Error(`article ${id} still ${res.body.embeddingStatus}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

const ARTICLES = {
  password: {
    title: 'Resetting your password',
    body:
      'If you forgot your password, open the login page and choose "Forgot password".\n\n' +
      'We send a password reset email within five minutes. If the reset email never arrives, ' +
      'check your spam folder and make sure the address on your account is correct.',
  },
  billing: {
    title: 'Understanding your invoice',
    body:
      'Invoices are issued on the first day of each month.\n\n' +
      'If an invoice shows a duplicate charge or the wrong amount, contact billing support with the invoice number.',
  },
  shipping: {
    title: 'International shipping',
    body: 'Orders outside the EU ship within 3 business days. Customs fees are paid by the recipient on delivery.',
  },
};

e2eDescribe('knowledge base (e2e)', () => {
  const run = Date.now().toString(36);
  const slug = `kb-acme-${run}`;
  const otherSlug = `kb-globex-${run}`;
  let admin: string;
  let agent: string;
  let customer: string;
  let otherAdmin: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    admin = (await registerCompany(slug, `admin@${slug}.test`)).accessToken;
    agent = (await addUser(admin, slug, `agent@${slug}.test`, 'Agent', 'agent')).token;
    customer = (await addUser(admin, slug, `cust@${slug}.test`, 'Customer', 'customer')).token;
    otherAdmin = (await registerCompany(otherSlug, `admin@${otherSlug}.test`)).accessToken;

    for (const [key, a] of Object.entries(ARTICLES)) {
      const res = await call('POST', '/kb/articles', { token: admin, body: { ...a, status: 'published' } });
      expect(res.status).toBe(201);
      ids[key] = res.body.id;
    }
    // Same password topic in another company: must never show up in Acme's search.
    await call('POST', '/kb/articles', {
      token: otherAdmin,
      body: { title: 'Globex password reset email', body: 'Globex secret: reset email never arrives? Call us.', status: 'published' },
    });
  });

  it('indexes published articles in the background', async () => {
    for (const id of Object.values(ids)) {
      const a = await waitIndexed(admin, id);
      expect(a.embeddingStatus).toBe('ready');
      expect(a.chunkCount).toBeGreaterThan(0);
    }
  });

  it('finds the most relevant article first', async () => {
    const res = await call('POST', '/kb/search', {
      token: customer,
      body: { query: 'the password reset email never arrives', limit: 3 },
    });
    expect(res.status).toBe(200);
    expect(res.body[0]).toMatchObject({ articleId: ids.password, title: 'Resetting your password' });
    expect(res.body[0].score).toBeGreaterThan(0);
    expect(res.body[0].snippet).toEqual(expect.any(String));

    const billing = await call('POST', '/kb/search', {
      token: customer,
      body: { query: 'duplicate charge on my invoice', limit: 3 },
    });
    expect(billing.body[0].articleId).toBe(ids.billing);
  });

  it("never returns another company's articles", async () => {
    const res = await call('POST', '/kb/search', {
      token: admin,
      body: { query: 'password reset email never arrives', limit: 10, minScore: 0 },
    });
    expect(res.body.map((h: { title: string }) => h.title)).not.toContain('Globex password reset email');
    expect((await call('GET', `/kb/articles/${ids.password}`, { token: otherAdmin })).status).toBe(404);
  });

  it('enforces who can write and publish', async () => {
    expect(
      (await call('POST', '/kb/articles', { token: customer, body: { title: 'Hack', body: 'x' } })).status,
    ).toBe(403);
    expect(
      (await call('POST', '/kb/articles', { token: agent, body: { title: 'Agent post', body: 'x', status: 'published' } }))
        .status,
    ).toBe(403);
    const draft = await call('POST', '/kb/articles', {
      token: agent,
      body: { title: 'Agent draft about refunds', body: 'Refunds take 5 days.' },
    });
    expect(draft.status).toBe(201);
    expect(draft.body).toMatchObject({ status: 'draft', embeddingStatus: 'none' });
    expect(
      (await call('PATCH', `/kb/articles/${ids.password}`, { token: agent, body: { title: 'Edited by agent' } })).status,
    ).toBe(403);
    expect((await call('DELETE', `/kb/articles/${draft.body.id}`, { token: agent })).status).toBe(403);

    // Customers never see drafts.
    expect((await call('GET', `/kb/articles/${draft.body.id}`, { token: customer })).status).toBe(404);
    const list = await call('GET', '/kb/articles', { token: customer });
    expect(list.body.items.every((a: { status: string }) => a.status === 'published')).toBe(true);
  });

  it('re-indexes on edit and removes unpublished articles from search', async () => {
    const edited = await call('PATCH', `/kb/articles/${ids.shipping}`, {
      token: admin,
      body: { body: 'Orders to the UK need a customs declaration. Tracking numbers arrive by SMS.' },
    });
    expect(edited.body.embeddingStatus).toBe('pending');
    expect((await waitIndexed(admin, ids.shipping)).embeddingStatus).toBe('ready');
    const found = await call('POST', '/kb/search', {
      token: admin,
      body: { query: 'customs declaration for the UK', limit: 1 },
    });
    expect(found.body[0]?.articleId).toBe(ids.shipping);

    const unpublished = await call('PATCH', `/kb/articles/${ids.shipping}`, { token: admin, body: { status: 'draft' } });
    expect(unpublished.body).toMatchObject({ status: 'draft', embeddingStatus: 'none', chunkCount: 0 });
    const gone = await call('POST', '/kb/search', {
      token: admin,
      body: { query: 'customs declaration for the UK', limit: 5, minScore: 0 },
    });
    expect(gone.body.map((h: { articleId: string }) => h.articleId)).not.toContain(ids.shipping);
  });

  it('deletes articles (admin)', async () => {
    expect((await call('DELETE', `/kb/articles/${ids.billing}`, { token: admin })).status).toBe(204);
    expect((await call('GET', `/kb/articles/${ids.billing}`, { token: admin })).status).toBe(404);
  });
});
