import * as argon2 from 'argon2';
import { Queue } from 'bullmq';
import { Client } from 'pg';
import { redisOptionsFromUrl } from '../config/env';
import { AI_QUEUE, AiJob } from '../queues';
import { COMPANIES, DEMO_PASSWORD, type DemoCompany, type DemoTopic } from './seed-data';

/**
 * Loads realistic demo data: two companies, each with an admin, agents, customers,
 * help articles and ~30 days of ticket history (assignments, replies, internal notes,
 * status changes, overdue tickets). Help articles are queued for the worker to index.
 *
 *   docker compose run --rm migrate node dist/db/seed.js           # skip if already seeded
 *   docker compose run --rm migrate node dist/db/seed.js --reset   # wipe demo companies first
 *
 * Runs as the database owner so it can backdate timestamps. Deterministic (fixed random seed).
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Small deterministic PRNG so every run produces the same data. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261202);
const between = (a: number, b: number) => a + rand() * (b - a);
const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];

const emailFor = (name: string, domain: string) => `${name.split(' ')[0].toLowerCase()}@${domain}`;

type Status = 'open' | 'in_progress' | 'waiting_on_customer' | 'resolved' | 'closed';
type Outcome = 'unassigned' | 'assigned' | Exclude<Status, 'open'>;

interface Person {
  id: string;
  name: string;
}

interface PlannedEvent {
  at: Date;
  actor: Person;
  type: string;
  oldValue: string | null;
  newValue: string | null;
}
interface PlannedComment {
  at: Date;
  author: Person;
  body: string;
  internal: boolean;
}

function chooseOutcome(ageDays: number): Outcome {
  const r = rand();
  if (ageDays > 7) {
    if (r < 0.45) return 'resolved';
    if (r < 0.75) return 'closed';
    if (r < 0.85) return 'in_progress';
    if (r < 0.95) return 'waiting_on_customer';
    return 'assigned';
  }
  if (ageDays > 2) {
    if (r < 0.3) return 'resolved';
    if (r < 0.4) return 'closed';
    if (r < 0.65) return 'in_progress';
    if (r < 0.85) return 'waiting_on_customer';
    return 'assigned';
  }
  if (r < 0.3) return 'unassigned';
  if (r < 0.5) return 'assigned';
  if (r < 0.8) return 'in_progress';
  if (r < 0.9) return 'waiting_on_customer';
  return 'resolved';
}

/** Simulates one ticket's life; stops at "now" so nothing is in the future. */
function simulate(topic: DemoTopic, created: Date, customer: Person, agents: Person[], outcome: Outcome) {
  const now = Date.now();
  let t = created.getTime();
  let status: Status = 'open';
  let assignee: Person | null = null;
  const events: PlannedEvent[] = [{ at: created, actor: customer, type: 'created', oldValue: null, newValue: null }];
  const comments: PlannedComment[] = [];

  const advance = (minH: number, maxH: number) => {
    const next = t + between(minH, maxH) * HOUR;
    if (next >= now - 60_000) return false;
    t = next;
    return true;
  };
  const setStatus = (to: Status, actor: Person) => {
    events.push({ at: new Date(t), actor, type: 'status', oldValue: status, newValue: to });
    status = to;
  };
  const say = (author: Person, body: string, internal = false) =>
    comments.push({ at: new Date(t), author, body, internal });

  run: {
    if (outcome === 'unassigned') break run;
    const agent = pick(agents);
    if (!advance(0.2, 3)) break run;
    events.push({ at: new Date(t), actor: agent, type: 'assigned', oldValue: null, newValue: agent.name });
    assignee = agent;
    if (outcome === 'assigned') break run;

    if (!advance(0.3, 5)) break run;
    say(agent, topic.agentReply);
    setStatus('in_progress', agent);
    if (topic.internalNote && rand() < 0.7 && advance(0.1, 1)) say(agent, topic.internalNote, true);
    if (outcome === 'in_progress') break run;

    if (!advance(0.5, 8)) break run;
    say(agent, topic.question);
    setStatus('waiting_on_customer', agent);
    if (outcome === 'waiting_on_customer') break run;

    if (!advance(1, 30)) break run;
    say(customer, topic.customerReply);
    setStatus('in_progress', customer);

    if (!advance(0.5, 20)) break run;
    say(agent, topic.resolution);
    setStatus('resolved', agent);
    if (outcome === 'resolved') break run;

    if (!advance(6, 72)) break run;
    setStatus('closed', rand() < 0.5 ? customer : agent);
  }

  const dueHours = topic.priority === 'urgent' ? 8 : topic.priority === 'high' ? 24 : null;
  return {
    status,
    assignee,
    events,
    comments,
    dueAt: dueHours ? new Date(created.getTime() + dueHours * HOUR) : null,
    updatedAt: new Date(t),
  };
}

interface EmbedJob {
  tenantId: string;
  articleId: string;
  version: string;
  requestedBy: string;
}

async function seedCompany(db: Client, jobs: EmbedJob[], c: DemoCompany, passwordHash: string) {
  const longAgo = new Date(Date.now() - 40 * DAY);
  const {
    rows: [tenant],
  } = await db.query(
    `INSERT INTO tenants (name, slug, plan, created_at) VALUES ($1, $2, 'business', $3) RETURNING id`,
    [c.name, c.slug, longAgo],
  );

  const addUser = async (name: string, role: string, email = emailFor(name, c.domain)) => {
    const { rows } = await db.query(
      `INSERT INTO users (tenant_id, email, password_hash, name, role, created_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [tenant.id, email, passwordHash, name, role, longAgo],
    );
    return { id: rows[0].id as string, name };
  };

  const admin = await addUser(c.admin, 'admin', `admin@${c.domain}`);
  const agents = [];
  for (const n of c.agents) agents.push(await addUser(n, 'agent'));
  const customers = [];
  for (const n of c.customers) customers.push(await addUser(n, 'customer'));

  // Help articles; published ones are queued for embedding by the worker.
  let queued = 0;
  for (const [i, a] of c.articles.entries()) {
    const updatedAt = new Date(Date.now() - (30 - i) * DAY);
    const author = i % 3 === 0 ? admin : pick(agents);
    const {
      rows: [row],
    } = await db.query(
      `INSERT INTO kb_articles (tenant_id, title, body, status, author_id, embedding_status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id, updated_at`,
      [tenant.id, a.title, a.body, a.status, author.id, a.status === 'published' ? 'pending' : 'none', updatedAt],
    );
    if (a.status === 'published') {
      jobs.push({
        tenantId: tenant.id,
        articleId: row.id,
        version: (row.updated_at as Date).toISOString(),
        requestedBy: admin.id,
      });
      queued++;
    }
  }

  // Tickets spread over the last 30 days, inserted oldest first so numbers follow time.
  const plans = Array.from({ length: c.ticketCount }, (_, i) => {
    const ageDays = between(0.05, 29.5);
    return { topic: c.topics[i % c.topics.length], created: new Date(Date.now() - ageDays * DAY), ageDays };
  }).sort((a, b) => a.created.getTime() - b.created.getTime());

  const counts: Record<string, number> = {};
  for (const p of plans) {
    const customer = pick(customers);
    const sim = simulate(p.topic, p.created, customer, agents, chooseOutcome(p.ageDays));
    counts[sim.status] = (counts[sim.status] ?? 0) + 1;

    const {
      rows: [ticket],
    } = await db.query(
      `INSERT INTO tickets (tenant_id, title, description, status, priority, category, created_by, assignee_id, due_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        tenant.id,
        p.topic.title,
        p.topic.description,
        sim.status,
        p.topic.priority,
        p.topic.category,
        customer.id,
        sim.assignee?.id ?? null,
        sim.dueAt,
        p.created,
        sim.updatedAt,
      ],
    );
    for (const e of sim.events) {
      await db.query(
        `INSERT INTO ticket_events (tenant_id, ticket_id, actor_id, type, old_value, new_value, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenant.id, ticket.id, e.actor.id, e.type, e.oldValue, e.newValue, e.at],
      );
    }
    for (const m of sim.comments) {
      await db.query(
        `INSERT INTO ticket_comments (tenant_id, ticket_id, author_id, body, is_internal, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [tenant.id, ticket.id, m.author.id, m.body, m.internal, m.at],
      );
    }
  }

  const summary = Object.entries(counts)
    .map(([s, n]) => `${n} ${s}`)
    .join(', ');
  console.log(
    `  ${c.name} (${c.slug}): 1 admin, ${agents.length} agents, ${customers.length} customers, ` +
      `${c.articles.length} articles (${queued} queued for indexing), ${plans.length} tickets: ${summary}`,
  );
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  if (!url || !redisUrl) throw new Error('MIGRATION_DATABASE_URL and REDIS_URL must be set');
  const reset = process.argv.includes('--reset');
  const slugs = COMPANIES.map((c) => c.slug);

  const db = new Client({ connectionString: url });
  await db.connect();
  const queue = new Queue(AI_QUEUE, {
    connection: redisOptionsFromUrl(redisUrl),
    defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 1000 },
  });
  try {
    const existing = await db.query(`SELECT slug FROM tenants WHERE slug = ANY($1)`, [slugs]);
    if (existing.rowCount && !reset) {
      console.log(`Demo data already present (${existing.rows.map((r) => r.slug).join(', ')}). Use --reset to recreate.`);
      return;
    }

    const passwordHash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });
    await db.query('BEGIN');
    try {
      if (reset) {
        const del = await db.query(`DELETE FROM tenants WHERE slug = ANY($1)`, [slugs]);
        if (del.rowCount) console.log(`Removed ${del.rowCount} existing demo compan${del.rowCount === 1 ? 'y' : 'ies'}.`);
      }
      console.log('Seeding demo data:');
      const jobs: EmbedJob[] = [];
      for (const c of COMPANIES) await seedCompany(db, jobs, c, passwordHash);
      await db.query('COMMIT');
      // Queue indexing only after commit, so the worker can see the articles.
      for (const job of jobs) await queue.add(AiJob.EmbedArticle, job);
      console.log(`Queued ${jobs.length} articles for search indexing.`);
    } catch (err) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
    console.log('Done. Demo logins are listed in README.md ("Demo data").');
  } finally {
    await queue.close();
    await db.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
