# Live demo guide

A 15-minute path through the system that shows every core requirement, followed by the technical
questions a reviewer is likely to ask, with short answers and where to point in the code.

## Before the demo

```bash
docker compose up -d                                        # stack running
docker compose run --rm migrate node dist/db/seed.js --reset   # fresh demo data, dated relative to today
docker compose --profile tools up -d                        # optional: pgAdmin + RedisInsight
```

Logins (company ID / email, password `Demo-pass-2026!`) are in the README. Keep three browser
profiles or windows ready: **Acme admin**, **Acme agent** (`agnes@acme.example`), **Acme customer**
(`carl@acme.example`).

## Demo script

| # | Show | Requirement |
| --- | --- | --- |
| 1 | `docker compose ps`: postgres, redis, migrate (exited 0), api, worker, web; all ports on 127.0.0.1 | 8 Docker |
| 2 | Log in as the **customer**: lands on "My tickets", which shows only Carl's tickets; no Dashboard link | 2 RBAC |
| 3 | Customer: **New ticket** "My card payment was declined". Related help articles appear while typing; submit | 3, 5 |
| 4 | **Agent**: ticket list, filter *Unassigned*, search `declined`, open the new ticket | 4 |
| 5 | Agent: **Assign to me**, reply, add an **internal note**, set *Waiting on customer*; history updates | 4 |
| 6 | Agent: **Summarize** and **Suggest reply** in the AI panel; show cited article and "Use this reply" | 6 |
| 7 | Customer: refresh: sees the reply but **not** the internal note; replies; ticket returns to *In progress* | 2, 4 |
| 8 | **Admin**: Knowledge base: create and publish an article; it goes *Indexing…* → *Searchable* | 5 |
| 9 | Admin: **Dashboard** (first menu item; staff land here after login): KPIs, 30-day chart, workload, AI usage | 7 |
| 10 | Swagger at `/api/docs`; `docs/API.md`; run the tests (below) | 9 |
| 11 | Isolation: log in as `admin@globex.example`: none of Acme's data; pgAdmin as `app_user` returns 0 rows until `set_config('app.tenant_id', …)` | 1 |

Run the tests live (about 3 minutes, all in Docker):

```bash
docker build -f infra/docker/api.Dockerfile --target test -t supportdesk-api-test .
docker run --rm --network supportdesk-ai_default -e E2E_BASE_URL=http://api:3000 supportdesk-api-test
powershell -ExecutionPolicy Bypass -File scripts/smoke-test.ps1
```

## Likely questions

**How is one company's data kept away from another's?**
Three layers. The company id comes only from the verified JWT. Every query runs in
`DbService.withTenant()` (`apps/api/src/db/db.service.ts`), which sets `app.tenant_id` for that
transaction. PostgreSQL row-level security (`migrations/0001_init.sql`, forced on all 10 tenant
tables) only exposes matching rows, and the API connects as `app_user`, which can't bypass RLS. So a
missing `WHERE` clause can't leak data. Tests: `tickets.e2e.spec.ts`, `kb.e2e.spec.ts`, `dashboard.e2e.spec.ts`.

**Is this Clean Architecture?**
No: it's a layered modular monolith (controller → service → database), and services query
PostgreSQL directly through Drizzle. Clean Architecture ideas are used where they pay off: the AI
vendor sits behind the `LlmProvider` port with OpenAI and offline adapters, domain rules such as
`canTransition()` are framework-free in `packages/shared`, Zod validates every input at the boundary,
and RLS enforces tenant isolation below the code. Moving further would mean repository interfaces
per feature and use-case classes tested with in-memory repositories (`docs/ARCHITECTURE.md`,
"Architecture style").

**Why is it a modular monolith?**
Monolith: one codebase (`apps/api`) built and released together, one PostgreSQL database, and
features calling each other in-process. The worker is the same build with a different entry point
(`worker.ts`), not a separate service. Modular: each feature (`auth`, `users`, `tickets`, `kb`,
`assist`, `dashboard`, `ai`) is its own NestJS module with the same controller → service → DTO shape
and explicit imports and exports; shared infrastructure (`db`, `redis`, `queue`) is provided once, and
domain rules live framework-free in `packages/shared`.

**Monolith or microservices: which is better here?**
The modular monolith. Microservices solve team-scaling and independent-deployment problems this
project doesn't have. The data is tightly linked per tenant, so one database keeps one transaction and
one set of RLS policies; split across services, every tenant check and join becomes a network call and
each service has to get isolation right on its own. The one part with different scaling needs, the AI
work, already runs in a separate worker over BullMQ and scales by adding workers. Microservices would
make sense with several teams shipping independently, a part needing very different scaling or
technology (for example GPU embeddings), physically separated enterprise tenants, or a database
bottleneck. The split order then: `ai`/`assist` first (already queue-based), then knowledge-base search.

**Why shared schema instead of a database per tenant?**
One migration path, one connection pool, works for thousands of tenants, and the database enforces
isolation. Per-tenant databases give stronger physical isolation and per-tenant backups; that's the
upgrade path for enterprise customers.

**How does authentication work? What if a token is stolen?**
Short-lived JWT (15 min) in memory plus a refresh token in an httpOnly SameSite=Strict cookie. Refresh
tokens are single use and stored only as SHA-256 hashes; reusing an old one revokes the whole family
(`auth.service.ts` → `refresh()`). Passwords are argon2id; login is rate-limited and doesn't reveal
which accounts exist. Known gap: a stolen access token stays valid up to 15 minutes.

**How is RBAC enforced?**
Global guards (`common/guards.ts`): `JwtAuthGuard` (deny by default unless `@Public()`) then
`RolesGuard` (`@Roles(...)`). Finer rules live in services, e.g. agents can only self-assign,
customers can only close their own tickets, only admins publish articles.

**How does the AI knowledge base work?**
Publishing queues a BullMQ job. The worker chunks the article (~500 tokens, overlap), embeds each
passage (OpenAI `text-embedding-3-small`, 1,536 dims) and stores it in `kb_chunks` with an HNSW cosine
index. Search embeds the query and orders by `<=>` distance, inside the tenant's RLS scope
(`kb/kb-search.service.ts`).

**How are summaries and replies generated, and how do you stop the AI leaking or misbehaving?**
Requests are cached by a hash of the ticket and model, otherwise queued (202) and polled. Replies are
grounded in the top 3 KB passages and cite them. Before text leaves: PII masking, ticket text wrapped
in delimiters with an instruction to treat it as data, look-alike tags neutralised; internal notes are
never sent to the reply model; drafts are only inserted for a human to send (`assist/`).

**What happens if OpenAI is down or out of credit?**
`ai/ai-router.ts` falls back to an offline stand-in (feature-hashing embeddings, rule-based
summaries/replies) and pauses OpenAI for 5 minutes via a Redis key shared by API and worker. Each
article and output records which model produced it; search never compares vectors from different
models; "Re-index all" upgrades the index once OpenAI works.

**Why a background worker instead of calling OpenAI in the request?**
LLM calls are slow and fail; a queue gives retries with back-off, no blocked HTTP requests, and job ids
that de-duplicate double clicks.

**How do you control AI cost?**
Content-hash cache (no call for an unchanged ticket), 20 requests per user per minute, a per-company
daily token budget, token counts stored per output and shown on the dashboard.

**What security did you add beyond auth?**
Secrets generated per install (no defaults; API refuses placeholders), ports bound to localhost, Redis
password, helmet headers on the API, CSP and frame denial on the web app, 200 kB body limit, per-IP,
login, sign-up and AI rate limits, Zod validation on every input. See the security table in
`docs/ARCHITECTURE.md`.

**How is it tested?**
82 API tests (40 unit, 42 end-to-end against the running stack), 6 web tests, a 29-check smoke test on
the demo data. End-to-end tests create their own companies, so they don't depend on existing data.

**What would you do next?**
See "Known limitations and future improvements" in the README.
