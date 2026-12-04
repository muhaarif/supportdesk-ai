# Architecture

SupportDesk AI is a **modular monolith**: one NestJS codebase that runs as two processes (the HTTP
API and a background worker), a React single-page app, PostgreSQL with pgvector, and Redis. All of
it starts with one `docker compose up`.

## System diagram

```mermaid
flowchart LR
  browser["Browser<br/>React SPA (apps/web)"]
  nginx["nginx<br/>static files + /api proxy<br/>security headers"]
  api["API (apps/api, main.ts)<br/>guards → controllers → services"]
  worker["Worker (apps/api, worker.ts)<br/>KB indexing, AI summaries/replies"]
  pg[("PostgreSQL 16 + pgvector<br/>row-level security")]
  redis[("Redis 7<br/>BullMQ queue, rate limits,<br/>cache, AI pause flag")]
  ai["AiRouter<br/>OpenAI → offline fallback"]

  browser -- "HTTPS/JSON, Bearer JWT" --> nginx
  nginx -- "/api/*" --> api
  api -- "SQL in withTenant()" --> pg
  api -- "enqueue jobs, rate limits, cache" --> redis
  redis -- "jobs" --> worker
  worker -- "SQL in withTenant()" --> pg
  worker --> ai
  api -- "embed search queries" --> ai
```

| Component | Responsibility |
| --- | --- |
| **web** (React, Vite, TanStack Query, Tailwind, Recharts) | UI; keeps the access token in memory; calls the API on the same origin. Menu: Dashboard (staff only), Tickets, Knowledge base; `/` sends staff to the dashboard, customers to their tickets, and signed-out visitors to the login page |
| **nginx** | Serves the built SPA, forwards `/api/` to the API, sets CSP and other security headers |
| **api** (NestJS) | Authentication, authorisation, validation, business rules, Swagger |
| **worker** (same code, `worker.ts`) | Slow work off the request path: chunking and embedding articles, generating summaries and reply drafts |
| **PostgreSQL + pgvector** | All data, vector search (HNSW), full-text search, tenant isolation via row-level security |
| **Redis** | BullMQ job queue, rate-limit counters, dashboard cache, shared "OpenAI paused" flag |
| **migrate** (one-shot) | Creates the limited `app_user` role and applies SQL migrations before the API starts |

## Code structure (apps/api)

Each feature is a NestJS module with the same shape: `*.controller.ts` (routes, roles, validation,
Swagger) → `*.service.ts` (logic and queries) with `*.dto.ts` (Zod schemas). Infrastructure modules
(`db`, `redis`, `queue`, `ai`, `auth`) are global.

### Architecture style

This is a **layered modular monolith**, not a strict Clean Architecture. Each feature runs
controller → service → database, and services query PostgreSQL directly through Drizzle; there
are no separate use-case classes or repository interfaces. Clean Architecture ideas are applied
where they pay off:

- **Ports and adapters for the AI vendor:** features depend on the `LlmProvider` interface
  (`ai/llm-provider.ts`); OpenAI and the offline stand-in are interchangeable adapters behind `AiRouter`.
- **Framework-free domain rules:** roles, statuses and the status-transition rules (`canTransition`)
  live in `packages/shared`, plain TypeScript shared by the API and tests.
- **Validation at the boundary:** Zod DTOs check every input before it reaches a service.
- **Isolation in the database:** tenant isolation is enforced by row-level security, not by service code.

**Why:** for this size, repository and use-case layers would add indirection without much benefit,
and the most important rule (tenant isolation) is already enforced below the code. **Path to Clean
Architecture:** a repository interface per feature (e.g. `TicketRepository`) with a Drizzle
implementation, service logic moved into use-case classes that depend only on those interfaces, and
use cases unit-tested with in-memory repositories.

```
src/
  main.ts, app.module.ts        API start-up: helmet, cookies, prefix /api/v1, CORS, Swagger
  worker.ts, worker.module.ts   worker start-up: BullMQ Worker on the "ai" queue
  config/env.ts                 Zod-validated environment (fails fast on bad config)
  db/                           schema, DbService.withTenant, migration runner, seed
  common/                       guards (IP rate limit, JWT, roles), decorators, Zod pipe
  auth/, users/                 login, refresh rotation, user management
  tickets/                      tickets, comments, history, search, filters
  kb/                           articles, chunker, ingest (worker), vector search
  ai/                           LlmProvider interface, OpenAI + offline providers, AiRouter
  assist/                       summaries and reply drafts, prompts, PII masking, fallback
  dashboard/                    statistics (raw SQL, cached 60 s)
```

## Request lifecycle

Every request passes three global guards, in order, before reaching a controller:

1. **IpRateLimitGuard**: at most `RATE_LIMIT_PER_MINUTE` (1,200) requests per client IP per minute.
2. **JwtAuthGuard**: verifies the Bearer JWT (unless the route is `@Public()`), puts
   `{ sub, tenantId, role }` on the request.
3. **RolesGuard**: enforces `@Roles(...)`.

Then a `ZodValidationPipe` validates the body or query, the controller calls its service, and the
service runs its queries inside `DbService.withTenant(actor.tenantId, ...)`.

## Multi-tenancy: shared schema + row-level security

**Decision:** one database and one schema for all companies, with `tenant_id` on every company-owned
table and PostgreSQL **row-level security (RLS)** enforcing isolation.

- `withTenant()` opens a transaction and runs `SELECT set_config('app.tenant_id', $1, true)` (local
  to that transaction). Every policy is `tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`.
- The API connects as `app_user` (`NOSUPERUSER NOBYPASSRLS`), and RLS is `FORCE`d, so even a query
  that forgets a `WHERE tenant_id = …` cannot read or write another company's rows. With no tenant
  set, queries return nothing.
- The tenant always comes from the verified JWT, never from the URL or body.
- Another company's records answer `404`, never `403`, so their existence isn't revealed.

**Why:** one migration path and connection pool for any number of tenants, and isolation enforced by
the database rather than by every developer remembering a filter. **Trade-off:** a noisy tenant shares
resources with others; schema- or database-per-tenant would give stronger physical isolation for
enterprise customers at the cost of more operational work.

## Authentication

- Passwords: argon2id. Login checks company slug + email + password; unknown users are verified
  against a dummy hash so timing and messages don't reveal which accounts exist.
- **Access token:** JWT, 15 minutes, kept in browser memory only (not `localStorage`).
- **Refresh token:** random, stored only as a SHA-256 hash, sent as an httpOnly, SameSite=Strict
  cookie scoped to `/api/v1/auth`, valid 7 days, **single use**: each refresh issues a new one, and
  presenting a used one revokes the whole token family (theft detection).
- Rate limits: 5 logins per minute per IP + company + email; 10 company sign-ups per hour per IP.

## AI design

```mermaid
sequenceDiagram
  participant UI as Web (AiPanel)
  participant API
  participant PG as PostgreSQL
  participant R as Redis (BullMQ)
  participant W as Worker
  participant AI as AiRouter

  UI->>API: POST /tickets/:id/ai/summary
  API->>PG: load ticket, hash(content + model)
  alt result with same hash exists
    API-->>UI: 200 { status: done, output }
  else
    API->>R: add job (id = ticket + hash)
    API-->>UI: 202 { status: queued, jobId }
    R->>W: job
    W->>AI: chat (OpenAI) or null on failure
    AI-->>W: result, or fallback to rule-based assistant
    W->>PG: insert ai_outputs
    UI->>API: GET /ai/jobs/:jobId (poll)
    API-->>UI: 200 { state: completed, output }
  end
```

- **Knowledge base (RAG):** publishing an article queues `kb.embed`; the worker splits it into
  ~500-token passages with 200-character overlap, embeds `title + passage`, and stores
  `vector(1536)` rows with an HNSW cosine index. Search embeds the query and orders by cosine distance.
- **Reply drafts** search the knowledge base with the customer's words and ground the draft in the
  top 3 passages, citing them. **Internal notes are never sent to the reply model.**
- **Safety:** emails, card and phone numbers are masked before text leaves for the LLM; ticket text is
  wrapped in delimiters the model is told to treat as data, and look-alike tags are neutralised.
- **Cost control:** results are cached by a hash of the ticket content and model; 20 AI requests per
  user per minute; per-company daily token budget.
- **Resilience:** `AiRouter` tries OpenAI first; on failure (no credit, bad key, rate limit, outage)
  it uses an offline stand-in (feature-hashing embeddings + rule-based summaries/replies) and pauses
  OpenAI for 5 minutes (30 s for network errors) via a Redis key shared by API and worker. Each article
  and output records the model that produced it; search never compares vectors across models.

## Key technical decisions

| Decision | Alternatives | Why |
| --- | --- | --- |
| NestJS | Express, Fastify | Modules, DI and guards map directly to RBAC and feature boundaries; Swagger from decorators |
| Modular monolith + worker | Microservices | Simpler to build, test and run; module boundaries keep a later split possible |
| Layered feature modules (controller → service → DB) | Clean Architecture (use cases + repository interfaces) | Less indirection at this size; ports and adapters used where vendors change (AI) |
| Shared schema + RLS | Schema/DB per tenant | Scales to many tenants with one migration path; isolation enforced by the database |
| Drizzle ORM + hand-written SQL migrations | Prisma, TypeORM | Native pgvector type; RLS policies, triggers and indexes stay explicit in SQL |
| pgvector in PostgreSQL | Separate vector DB | One datastore, transactional with the rest, tenant-isolated by the same RLS |
| BullMQ on Redis | Inline calls, RabbitMQ | LLM calls are slow and flaky: retries, back-off, de-duplicated job ids, no blocked requests |
| Zod validation | class-validator | Same schema validates and types the input; precise per-field errors |
| Access token in memory + httpOnly refresh cookie | Token in localStorage | Not readable by injected scripts; refresh rotation limits a stolen token's value |
| Provider interface + fallback | Direct SDK calls | Swap vendors (OpenAI, Claude, local models) without touching features; keeps working offline |

## Security summary

| Layer | Controls |
| --- | --- |
| Database | RLS forced on all tenant tables; non-superuser app role; parameterised queries; UUIDs validated; ports bound to 127.0.0.1 |
| API | Global JWT + role guards (deny by default); Zod validation; 200 kB body limit; helmet headers, no `X-Powered-By`; per-IP, login, sign-up and AI rate limits; strict CORS; 404 for cross-tenant ids |
| Auth | argon2id; 15-min JWT; rotating single-use refresh tokens stored as hashes; reuse detection; httpOnly SameSite=Strict cookie |
| Web | CSP (`default-src 'self'`, no inline scripts), `X-Frame-Options: DENY`, nosniff, referrer and permissions policies; React output escaping; token never in storage |
| Secrets | No defaults in Compose; `scripts/setup-env` generates random secrets; API refuses placeholder JWT secrets; `.env` git-ignored; Redis password required |
| AI | PII masking, prompt-injection delimiters, internal notes excluded from replies, human sends every draft, budgets |
