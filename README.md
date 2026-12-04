# SupportDesk AI

An AI-powered, multi-tenant customer support and ticket management system. Companies sign up,
their customers open tickets, agents work them with AI summaries and knowledge-base-grounded reply
drafts, and admins watch a live dashboard. Every company's data is isolated by PostgreSQL row-level
security.

**Stack:** React 18 + TypeScript · NestJS 10 (Node.js 22) · PostgreSQL 16 + pgvector · Redis 7 + BullMQ ·
OpenAI (with an automatic offline fallback) · Docker Compose · nginx

| Document | Contents |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System and AI diagrams, request lifecycle, multi-tenancy, auth, design decisions, security |
| [docs/DATABASE.md](docs/DATABASE.md) | ER diagram, tables, enums, row-level security, indexes, migrations |
| [docs/API.md](docs/API.md) | Endpoint reference, real request/response walkthrough, errors and limits |
| [docs/openapi.json](docs/openapi.json) | OpenAPI 3 spec (also served live as Swagger UI) |
| [docs/DEMO.md](docs/DEMO.md) | Live demo script and technical Q&A |

## Requirements coverage

| # | Requirement | Implementation |
| --- | --- | --- |
| 1 | Multi-tenant, company-level isolation | `tenant_id` on every table + PostgreSQL row-level security, non-superuser DB role, tenant only from the JWT |
| 2 | Authentication and RBAC | argon2id, 15-min JWT + rotating single-use refresh cookie, global guards, roles admin / agent / customer |
| 3 | Ticket creation and management | Per-company numbering (TCK-n), edits, due dates, full change history |
| 4 | Assignment, status, comments, search, filters | Assignment rules, enforced status workflow, replies + internal notes, full-text + partial + number search, filters, sort, pagination |
| 5 | AI knowledge base (PostgreSQL + pgvector) | Background chunking and embedding, `vector(1536)` with HNSW index, semantic search, suggestions while a customer types |
| 6 | AI summaries and suggested responses | Queued generation, content-hash cache, replies grounded in and citing KB articles, PII masking, prompt-injection guards |
| 7 | Admin dashboard | KPIs, 30-day created vs resolved chart, status/priority breakdowns, team workload, AI usage |
| 8 | Docker setup | One `docker compose up`: postgres, redis, migrate, api, worker, web (+ optional pgAdmin, RedisInsight) |
| 9 | API docs and automated tests | Swagger + `docs/API.md`; 82 API tests (unit + end-to-end), 6 web tests, 29-check smoke test |

## Architecture at a glance

```mermaid
flowchart LR
  browser["React SPA"] --> nginx["nginx"]
  nginx -- "/api" --> api["NestJS API"]
  api --> pg[("PostgreSQL + pgvector<br/>RLS")]
  api --> redis[("Redis")]
  redis -- "jobs" --> worker["Worker (same code)"]
  worker --> pg
  worker --> ai["OpenAI or offline fallback"]
```

The API and the worker are one NestJS codebase run as two processes; slow AI work goes through a
BullMQ queue. It is a layered modular monolith (controller → service → database per feature), with
ports and adapters for the AI vendor and framework-free domain rules in `packages/shared`; it is not
a strict Clean Architecture. Details and design decisions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start

**Prerequisites:** Docker Desktop (or Docker Engine + Compose v2). Nothing else; Node is only
needed for local development without Docker.

```bash
# 1. Create .env with freshly generated secrets (never committed)
powershell -ExecutionPolicy Bypass -File scripts/setup-env.ps1     # Windows
sh scripts/setup-env.sh                                            # macOS / Linux

# 2. (Optional) put an OpenAI key in .env: OPENAI_API_KEY=sk-...
#    Without one, the app runs fully on the offline fallback.

# 3. Build and start (first build takes a few minutes)
docker compose up --build -d

# 4. Load the demo data
docker compose run --rm migrate node dist/db/seed.js
```

| URL | What |
| --- | --- |
| http://localhost:8080 | Web app (staff start on the Dashboard, customers on their tickets) |
| http://localhost:8080/api/docs | Swagger UI (interactive API docs) |
| http://localhost:8080/api/v1/health | Health check (database + Redis) |
| http://localhost:5050, http://localhost:5540 | pgAdmin, RedisInsight (`docker compose --profile tools up -d`) |

All ports are bound to `127.0.0.1`. Start-up order is automatic: databases healthy → `migrate` creates
the `app_user` role and applies migrations → API and worker → web.

To stop: `docker compose down` (keeps data). To wipe everything: `docker compose down -v`.

## Demo data and credentials

`seed.js` creates two **fictional** companies with ~30 days of history (assignments, replies,
internal notes, status changes, overdue tickets) and help articles; the worker indexes the articles
within seconds. `--reset` wipes and reloads them.

**Password for every demo user: `Demo-pass-2026!`** (local demo only). Sign in with company ID + email:

| Company ID | Role | Email | Data |
| --- | --- | --- | --- |
| `acme` | Admin | `admin@acme.example` | Acme Cloud: 42 tickets, 8 articles (1 draft) |
| `acme` | Agent | `agnes@acme.example` (also `ravi@`, `sofia@`) | |
| `acme` | Customer | `carl@acme.example` (also `maya@`, `tom@`, `lena@`, `diego@`, `priya@`) | |
| `globex` | Admin | `admin@globex.example` | Globex Retail: 16 tickets, 4 articles |
| `globex` | Agent | `hana@globex.example` (also `marco@`) | |
| `globex` | Customer | `olivia@globex.example` (also `noah@`, `emma@`, `liam@`) | |

All names, companies and content are invented; email addresses use the reserved `.example` and
`.test` domains. No real or confidential data is included.

## API documentation

- Swagger UI at http://localhost:8080/api/docs: log in with `POST /auth/login`, click **Authorize**,
  paste the `accessToken`.
- [docs/API.md](docs/API.md): every endpoint, roles, and a walkthrough with real requests and responses.
- [docs/openapi.json](docs/openapi.json): the OpenAPI 3 spec.

## Tests

No local Node needed; tests run in Docker against the running stack:

```bash
# API: 40 unit + 42 end-to-end tests
docker build -f infra/docker/api.Dockerfile --target test -t supportdesk-api-test .
docker run --rm --network supportdesk-ai_default -e E2E_BASE_URL=http://api:3000 supportdesk-api-test

# Web: 6 component tests
docker build -f infra/docker/web.Dockerfile --target test -t supportdesk-web-test .
docker run --rm supportdesk-web-test

# Smoke test: 29 checks through the real UI-facing API with the demo data (Windows PowerShell)
powershell -ExecutionPolicy Bypass -File scripts/smoke-test.ps1
```

End-to-end tests create their own uniquely named companies, so they don't depend on or disturb the
demo data. Test files sit next to the code they cover (`*.spec.ts` unit, `*.e2e.spec.ts` end-to-end).

## Security

| Layer | Controls |
| --- | --- |
| Data isolation | PostgreSQL row-level security forced on all tenant tables; API uses a non-superuser role; tenant only from the JWT; cross-tenant ids return 404 |
| Authentication | argon2id passwords; 15-min JWT kept in memory; single-use refresh tokens stored as hashes in an httpOnly SameSite=Strict cookie, with reuse detection |
| Authorization | Global deny-by-default JWT guard + role guard; per-action rules in services |
| Input and transport | Zod validation on every input; 200 kB body limit; strict CORS; helmet headers on the API; CSP, frame denial, nosniff on the web app |
| Abuse limits | Per-IP (1,200/min), login (5/min), sign-up (10/hour/IP), AI (20/min/user), daily AI token budget per company |
| Secrets and network | No default secrets (Compose refuses to start without them; API rejects placeholders); `.env` git-ignored; Redis password; all ports on 127.0.0.1 |
| AI | PII masking before calls; prompt-injection delimiters; internal notes never sent to reply drafts; a human always sends replies |

## Database tools

`docker compose --profile tools up -d` starts:

- **pgAdmin** (http://localhost:5050): two pre-registered connections: `postgres` (sees every company;
  password `POSTGRES_PASSWORD` from `.env`) and `app_user` (row-level security applies; `APP_DB_PASSWORD`).
- **RedisInsight** (http://localhost:5540): accept its terms, then add host `redis`, port `6379`,
  password `REDIS_PASSWORD` from `.env`. Keys: `bull:ai:*` (jobs), `rl:*` (rate limits), `dash:*`
  (dashboard cache), `ai:primary:paused` (OpenAI fallback active).

## Project structure

```text
apps/
  api/                 NestJS API + background worker (same codebase)
    migrations/        SQL: tables, RLS policies, indexes, triggers
    src/
      auth/ users/     login, tokens, user management
      tickets/         tickets, comments, history, search
      kb/              articles, chunking, embedding, vector search
      ai/ assist/      LLM providers + fallback router; summaries and reply drafts
      dashboard/       statistics
      db/ common/      schema, tenant transactions, migrate/seed; guards, validation
  web/                 React + Vite + TanStack Query + Tailwind + Recharts
packages/shared/       roles, statuses, status-transition rules shared by API and tests
infra/                 Dockerfiles, nginx config + security headers, pgAdmin servers
scripts/               setup-env (secrets), smoke-test
docs/                  architecture, database, API, OpenAPI spec, demo guide
```

## Local development without Docker for the apps

Requires Node.js 22+ and pnpm 9 (`npm install -g pnpm@9`).

```bash
pnpm install
docker compose up -d postgres redis        # databases only
pnpm build
# export DATABASE_URL, MIGRATION_DATABASE_URL, APP_DB_PASSWORD, REDIS_URL, JWT_ACCESS_SECRET
# (use the values from .env with host localhost), then:
pnpm db:migrate
pnpm dev:api        # http://localhost:3000/api/docs
pnpm dev:worker
pnpm dev:web        # http://localhost:5173 (proxies /api to :3000)
```

## Configuration

All settings are in `.env` (template: [.env.example](.env.example)); the API validates them at
start-up and refuses to run with missing or placeholder secrets. Key ones: `OPENAI_API_KEY`,
`LLM_PROVIDER` (`auto` | `openai` | `mock`), `AI_DAILY_TOKEN_BUDGET`, `SWAGGER_ENABLED`,
`COOKIE_SECURE` (set `true` behind HTTPS), `RATE_LIMIT_PER_MINUTE`, `JWT_ACCESS_TTL`.

## Known limitations

- **OpenAI path not exercised end to end in this submission.** The OpenAI account used during
  development had no credit, so every AI result in testing came from the offline fallback (which also
  proved the fallback against a real failing account). The switching logic is unit-tested with fake
  providers, but the OpenAI HTTP calls have not been verified against a funded account. With a funded
  key the app switches automatically, and **Re-index all** upgrades the knowledge base.
- **Offline fallback is keyword-based.** It matches shared words, not meaning, and writes
  template-style replies.
- **Access tokens stay valid until expiry** (up to 15 minutes) after logout, deactivation or a role
  change; refresh tokens are revoked immediately.
- **No email:** no password reset, email verification, invitations or notifications. Admins set
  initial passwords.
- **No two-factor authentication.**
- **No attachments; tags** exist in the schema but aren't exposed in the API or UI.
- **No real-time updates:** the UI refetches and polls (AI jobs, indexing) instead of pushing.
- **Offset pagination**, fine for these volumes; large tenants would need keyset pagination.
- **Local setup is HTTP only;** production needs TLS in front and `COOKIE_SECURE=true`.
- **Fixed 1,536-dimension vectors** (OpenAI size); other embedding models need a migration.
- **No CI pipeline or browser end-to-end tests** (Playwright); tests are run manually in Docker.
- **Optional bonus items not implemented:** MCP integration, Go microservices, cloud deployment, Kubernetes.

## Future improvements

1. **CI/CD:** GitHub Actions running build, lint, unit and end-to-end tests (Compose) on every push;
   dependency and image vulnerability scanning.
2. **Token revocation:** a short Redis denylist (or per-user token version) checked by the JWT guard,
   so logout and deactivation take effect instantly.
3. **Account security:** email verification, password reset, optional TOTP two-factor login,
   lockout alerts, audit log of auth and admin events.
4. **MCP server:** expose `search_tickets`, `get_ticket`, `summarize_ticket`, `add_comment` and
   `search_kb` as MCP tools with per-tenant API keys.
5. **Real-time:** WebSocket/SSE (Socket.IO with the Redis adapter) for live ticket and job updates.
6. **Service split where it pays off:** extract the worker as `ai-service` and add a Go
   notification service consuming ticket events from Redis Streams.
7. **Deployment:** Terraform for AWS (RDS PostgreSQL with pgvector, ElastiCache, EKS), Helm charts,
   KEDA autoscaling of workers on queue depth, OpenTelemetry + Prometheus/Grafana.
8. **AI quality:** evaluation set for retrieval and drafts, hybrid search (full-text + vectors),
   re-ranking, configurable embedding dimensions, streaming responses.
9. **Product:** attachments, tags, SLAs and escalation, saved views, CSV export.
