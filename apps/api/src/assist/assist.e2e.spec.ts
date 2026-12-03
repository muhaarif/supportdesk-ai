/**
 * End-to-end AI assistant checks against a running API + worker (see auth.e2e.spec.ts).
 * With no OPENAI_API_KEY the worker uses the offline fallback; the flow is identical.
 */
import { addUser, call, e2eDescribe, registerCompany, E2E_TIMEOUT_MS } from '../test/e2e-client';

jest.setTimeout(E2E_TIMEOUT_MS);

async function poll(token: string, path: string, done: (body: any) => boolean, timeoutMs = 30_000) {
  const start = Date.now();
  for (;;) {
    const res = await call('GET', path, { token });
    if (done(res.body)) return res.body;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out polling ${path}: ${JSON.stringify(res.body)}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** Requests an AI output and waits for the job if it was queued. */
async function generate(token: string, ticketId: string, kind: 'summary' | 'suggest-reply', regenerate = false) {
  const res = await call('POST', `/tickets/${ticketId}/ai/${kind}`, { token, body: { regenerate } });
  if (res.status === 200) return { first: res, output: res.body.output };
  expect(res.status).toBe(202);
  const job = await poll(token, `/ai/jobs/${encodeURIComponent(res.body.jobId)}`, (b) =>
    ['completed', 'failed'].includes(b.state),
  );
  expect(job.state).toBe('completed');
  return { first: res, output: job.output };
}

e2eDescribe('AI assistant (e2e)', () => {
  const run = Date.now().toString(36);
  const slug = `ai-acme-${run}`;
  let admin: string;
  let agent: { token: string; id: string };
  let customer: { token: string; id: string };
  let otherAdmin: string;
  let ticketId: string;
  let articleId: string;

  beforeAll(async () => {
    admin = (await registerCompany(slug, `admin@${slug}.test`)).accessToken;
    agent = await addUser(admin, slug, `agent@${slug}.test`, 'Agnes Agent', 'agent');
    customer = await addUser(admin, slug, `alice@${slug}.test`, 'Alice Smith', 'customer');
    otherAdmin = (await registerCompany(`ai-globex-${run}`, `admin@ai-globex-${run}.test`)).accessToken;

    const article = await call('POST', '/kb/articles', {
      token: admin,
      body: {
        title: 'Fixing a declined card payment',
        body: 'If your card payment is declined at checkout, check that the card has not expired and that 3-D Secure is enabled. A declined payment is never charged.',
        status: 'published',
      },
    });
    articleId = article.body.id;
    await poll(admin, `/kb/articles/${articleId}`, (b) => b.embeddingStatus === 'ready');

    const t = await call('POST', '/tickets', {
      token: customer.token,
      body: { title: 'Card payment declined at checkout', description: 'My card payment keeps getting declined at checkout.' },
    });
    ticketId = t.body.id;
    await call('PATCH', `/tickets/${ticketId}/assign`, { token: agent.token, body: { assigneeId: agent.id } });
  });

  it('is staff-only and company-scoped', async () => {
    expect((await call('POST', `/tickets/${ticketId}/ai/summary`, { token: customer.token })).status).toBe(403);
    expect((await call('GET', `/tickets/${ticketId}/ai`, { token: customer.token })).status).toBe(403);
    expect((await call('POST', `/tickets/${ticketId}/ai/summary`, { token: otherAdmin })).status).toBe(404);
  });

  it('summarises a ticket in the background and caches the result', async () => {
    const { first, output } = await generate(agent.token, ticketId, 'summary');
    expect(first.status).toBe(202);
    expect(output.kind).toBe('summary');
    expect(output.bullets.length).toBeGreaterThanOrEqual(3);
    expect(output.content).toContain('Card payment declined at checkout');

    // Unchanged ticket: answered from the cache, no new job.
    const again = await call('POST', `/tickets/${ticketId}/ai/summary`, { token: agent.token });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ status: 'done', output: { id: output.id, stale: false } });
  });

  it("hides one company's jobs from another", async () => {
    const res = await call('POST', `/tickets/${ticketId}/ai/summary`, { token: agent.token, body: { regenerate: true } });
    expect(res.status).toBe(202);
    expect((await call('GET', `/ai/jobs/${encodeURIComponent(res.body.jobId)}`, { token: otherAdmin })).status).toBe(404);
    await poll(agent.token, `/ai/jobs/${encodeURIComponent(res.body.jobId)}`, (b) => b.state === 'completed');
  });

  it('drafts a reply grounded in the knowledge base, without leaking internal notes', async () => {
    await call('POST', `/tickets/${ticketId}/comments`, {
      token: agent.token,
      body: { body: 'INTERNAL: customer is on the legacy plan', isInternal: true },
    });
    const { output } = await generate(agent.token, ticketId, 'suggest-reply');
    expect(output.kind).toBe('reply');
    expect(output.content).toMatch(/^Hi Alice/);
    expect(output.content).not.toContain('legacy plan');
    expect(output.sources[0]).toMatchObject({ articleId, title: 'Fixing a declined card payment' });
    expect(['high', 'medium', 'low']).toContain(output.confidence);
  });

  it('marks outputs stale when the conversation changes', async () => {
    await call('POST', `/tickets/${ticketId}/comments`, {
      token: customer.token,
      body: { body: 'I also see error code 05 from my bank.' },
    });
    const latest = await call('GET', `/tickets/${ticketId}/ai`, { token: agent.token });
    expect(latest.body.summary.stale).toBe(true);
    expect(latest.body.reply.stale).toBe(true);

    const { output } = await generate(agent.token, ticketId, 'summary');
    expect(output.stale).toBe(false);
    expect(output.content).toContain('error code 05');
  });

  it('rejects unknown tickets and bad input', async () => {
    expect(
      (await call('POST', '/tickets/00000000-0000-4000-8000-000000000000/ai/summary', { token: agent.token })).status,
    ).toBe(404);
    expect(
      (await call('POST', `/tickets/${ticketId}/ai/summary`, { token: agent.token, body: { regenerate: 'yes' } })).status,
    ).toBe(400);
  });
});
