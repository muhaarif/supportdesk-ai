# API documentation

- **Interactive docs (Swagger UI):** http://localhost:8080/api/docs (try requests in the browser:
  log in, copy `accessToken`, click **Authorize**).
- **OpenAPI 3 spec:** [`docs/openapi.json`](openapi.json) (exported from the running API), also live
  at http://localhost:8080/api/docs-json.
- **Base URL:** `http://localhost:8080/api/v1` (through nginx) or `http://localhost:3000/api/v1` (direct).

## Conventions

| Topic | Rule |
| --- | --- |
| Auth | `Authorization: Bearer <accessToken>` on every route except register, login, refresh, logout, health |
| Tokens | Access token: JWT, 15 min. Refresh token: httpOnly cookie `sd_refresh` (path `/api/v1/auth`), 7 days, single use |
| Bodies | JSON, max 200 kB |
| Tenant | Always taken from the token; another company's ids return `404` |
| Pagination | `page` (from 1) and `pageSize` (1-100); responses include `total` |
| Errors | `{ statusCode, message, error }`, or `{ statusCode, code, message, details }` for validation and limits |

## Endpoints

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| POST | `/auth/register-tenant` | Public | Create a company and its first admin |
| POST | `/auth/login` | Public | Company slug + email + password → access token + refresh cookie |
| POST | `/auth/refresh` | Cookie | Rotate the refresh token, new access token |
| POST | `/auth/logout` | Cookie | Revoke the refresh token |
| GET | `/auth/me` | Any | Current user and company |
| GET | `/users` | Admin | List users |
| POST | `/users` | Admin | Create a user (`admin`/`agent`/`customer`) |
| PATCH | `/users/:id` | Admin | Change name, role or `isActive` |
| GET | `/users/assignable` | Admin, Agent | Active staff for the assignee picker |
| GET | `/tickets` | Any (customers: own) | List with filters, search, sort, pages |
| POST | `/tickets` | Any | Create a ticket |
| GET | `/tickets/:id` | Any (customers: own) | Ticket with comments; history for staff |
| PATCH | `/tickets/:id` | Admin, Agent | Edit title, description, priority, category, due date |
| PATCH | `/tickets/:id/status` | Admin, Agent; customer may close own | Change status (workflow enforced) |
| PATCH | `/tickets/:id/assign` | Admin (anyone on staff), Agent (self) | Assign or unassign |
| GET | `/tickets/:id/comments` | Any (customers: no internal notes) | Conversation |
| POST | `/tickets/:id/comments` | Any (`isInternal` staff only) | Reply or internal note |
| GET | `/kb/articles` | Any (customers: published) | List articles |
| POST | `/kb/articles` | Admin; Agent (drafts) | Create |
| GET | `/kb/articles/:id` | Any (customers: published) | Article with indexing status |
| PATCH | `/kb/articles/:id` | Admin; Agent (drafts) | Edit, publish, unpublish |
| DELETE | `/kb/articles/:id` | Admin | Delete |
| POST | `/kb/search` | Any | Semantic search `{ query, limit?, minScore? }` |
| POST | `/kb/reindex` | Admin | Re-embed all published articles |
| GET | `/tickets/:id/ai` | Admin, Agent | Latest summary and reply draft (with `stale` flag) |
| POST | `/tickets/:id/ai/summary` | Admin, Agent | `200` cached result or `202` + `jobId` |
| POST | `/tickets/:id/ai/suggest-reply` | Admin, Agent | Same, for a reply draft grounded in the KB |
| GET | `/ai/jobs/:jobId` | Admin, Agent | Job state and output |
| GET | `/dashboard/stats` | Admin (company), Agent (own queue) | KPIs, breakdowns, 30-day trend |
| GET | `/health` | Public | Database and Redis status |

## Walkthrough with real requests and responses

Captured from the running app (IDs shortened).

### 1. Register and log in

```http
POST /api/v1/auth/register-tenant
Content-Type: application/json

{ "companyName": "Northwind Support", "slug": "northwind", "adminName": "Nina Admin",
  "email": "nina@northwind.test", "password": "<8+ characters>" }
```

```json
201 Created
Set-Cookie: sd_refresh=<token>; Path=/api/v1/auth; HttpOnly; SameSite=Strict
{
  "accessToken": "eyJhbGciOi...",
  "user": { "id": "c8b445ae-...", "email": "nina@northwind.test", "name": "Nina Admin", "role": "admin", "isActive": true },
  "tenant": { "id": "a72d58f4-...", "name": "Northwind Support", "slug": "northwind" }
}
```

`POST /auth/login` with `{ "tenantSlug", "email", "password" }` returns the same shape. Wrong company,
email or password all return `401 { "message": "Invalid company, email or password" }`.

### 2. Create a ticket (customer)

```http
POST /api/v1/tickets
Authorization: Bearer <customer token>

{ "title": "Card payment declined at checkout",
  "description": "My card was declined twice when paying for the annual plan.",
  "priority": "high", "category": "billing" }
```

```json
201 Created
{
  "id": "ab5e4787-...", "number": 1, "key": "TCK-1",
  "title": "Card payment declined at checkout",
  "status": "open", "priority": "high", "category": "billing",
  "createdBy": { "id": "c4192cd7-...", "name": "Cara Customer" },
  "assignee": null, "dueAt": null,
  "createdAt": "2026-12-03T07:32:20.089Z", "updatedAt": "2026-12-03T07:32:20.089Z",
  "description": "My card was declined twice when paying for the annual plan.",
  "comments": [], "events": []
}
```

### 3. Work the ticket (agent)

```http
PATCH /api/v1/tickets/ab5e4787-.../assign      { "assigneeId": "<agent id>" }
POST  /api/v1/tickets/ab5e4787-.../comments    { "body": "Is 3-D Secure enabled on the card?" }
POST  /api/v1/tickets/ab5e4787-.../comments    { "body": "Gateway log shows a 3DS timeout.", "isInternal": true }
PATCH /api/v1/tickets/ab5e4787-.../status      { "status": "waiting_on_customer" }
```

Each returns the full ticket; history entries look like
`{ "type": "status", "oldValue": "open", "newValue": "waiting_on_customer", "actor": { "name": "Omar Agent" } }`.
When the customer replies, the ticket moves back to `in_progress` automatically. Customers never see
internal notes or history.

### 4. Search tickets

```http
GET /api/v1/tickets?status=open,in_progress,waiting_on_customer&priority=urgent&sort=priority&page=1&pageSize=20
GET /api/v1/tickets?q=declined          # full text, partial title, or ticket number (TCK-12 / 12)
```

```json
200 OK
{ "items": [ { "id": "ab5e4787-...", "key": "TCK-1", "title": "Card payment declined at checkout",
               "status": "in_progress", "priority": "urgent", "assignee": { "name": "Omar Agent" }, ... } ],
  "page": 1, "pageSize": 20, "total": 1 }
```

Other filters: `assignee=me|unassigned|<id>`, `category`, `from`, `to`; `sort=newest|oldest|updated|priority`.

### 5. Knowledge base

```http
POST /api/v1/kb/articles    (admin)
{ "title": "Fixing a failed card payment",
  "body": "If your card payment is declined, check that the card has not expired and that 3-D Secure is enabled. ...",
  "status": "published" }
```

Returns `201` with `"embeddingStatus": "pending"`; seconds later `GET /kb/articles/:id` shows
`"embeddingStatus": "ready"`, `"chunkCount": 1` and the `embeddingModel` used.

```http
POST /api/v1/kb/search      { "query": "my card payment was declined", "limit": 3 }
```

```json
200 OK
[ { "articleId": "e886b9bf-...", "title": "Fixing a failed card payment",
    "snippet": "If your card payment is declined, check that the card has not expired ...", "score": 0.735 } ]
```

### 6. AI summary and reply draft (staff)

```http
POST /api/v1/tickets/ab5e4787-.../ai/summary
```

```json
202 Accepted
{ "status": "queued", "jobId": "summary-ab5e4787-...-42cb52b6f1a7ca7b" }
```

```http
GET /api/v1/ai/jobs/summary-ab5e4787-...-42cb52b6f1a7ca7b
```

```json
200 OK
{ "state": "completed",
  "output": {
    "kind": "summary",
    "bullets": [
      "Issue: Card payment declined at checkout. My card was declined twice when paying for the annual plan.",
      "Conversation: 1 support reply and 1 customer reply; latest from Cara Customer: \"It was off.\"",
      "Internal notes (1): latest says \"Gateway log shows the 3DS challenge timed out.\"",
      "State: in progress, urgent priority, assigned to Omar Agent.",
      "Next step: Answer the customer's latest message."
    ],
    "model": "mock:extractive-v1", "tokensUsed": 0, "stale": false } }
```

Asking again while the ticket is unchanged returns `200 { "status": "done", "output": … }` from the
cache. `POST …/ai/suggest-reply` works the same and returns a draft with `sources` (cited articles)
and `confidence`. `model` shows `openai:gpt-4o-mini` when OpenAI is available, or `mock:…` when the
offline fallback produced it.

### 7. Dashboard

```http
GET /api/v1/dashboard/stats?refresh=true
```

```json
200 OK
{ "scope": "company",
  "kpis": { "open": 13, "unassigned": 1, "overdue": 8, "urgent": 3, "createdLast30Days": 42, "total": 42,
            "avgFirstResponseHours": 4.6, "avgResolutionHours": 34.3 },
  "byStatus": [ { "status": "open", "count": 4 }, ... ],
  "openByPriority": [ { "priority": "urgent", "count": 3 }, ... ],
  "perDay": [ { "day": "YYYY-MM-DD", "created": n, "resolved": n }, ... 30 days ],
  "agents": [ ... ], "ai": { ... }, "kb": { ... } }
```

Values above are from the Acme demo company; they shift as the sample data ages (it is generated
relative to the seed date). Agents get `"scope": "mine"` (only tickets assigned to them) without
`agents`, `ai` or `kb`.

## Errors and limits

| Status | When | Example |
| --- | --- | --- |
| 400 | Invalid input | `{"statusCode":400,"code":"VALIDATION_FAILED","message":"Validation failed","details":{"title":["String must contain at least 3 character(s)"]}}` |
| 400 | Rule broken | `{"message":"A ticket cannot move from closed to resolved","statusCode":400}` |
| 401 | Missing/expired token, wrong login | `{"message":"Missing access token","statusCode":401}` |
| 403 | Role not allowed | `{"message":"Your role does not allow this action","statusCode":403}` |
| 404 | Not found, or another customer's/company's record | `{"message":"Ticket not found","statusCode":404}` |
| 409 | Duplicate slug or email | `{"message":"That company slug is already taken","statusCode":409}` |
| 413 | Body over 200 kB | |
| 429 | Rate limit or AI budget | `{"statusCode":429,"code":"RATE_LIMITED","message":"Too many attempts. Try again in 58 seconds."}` |

| Limit | Value |
| --- | --- |
| Requests per IP | 1,200 per minute (`RATE_LIMIT_PER_MINUTE`) |
| Logins | 5 per minute per IP + company + email |
| Company sign-ups | 10 per hour per IP |
| AI requests | 20 per minute per user |
| AI tokens | 200,000 per company per day (`AI_DAILY_TOKEN_BUDGET`) |
