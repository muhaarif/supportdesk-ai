export const API_BASE = '/api/v1';

export interface Health {
  status: 'ok' | 'degraded';
  db: 'ok' | 'down';
  redis: 'ok' | 'down';
}

export type Role = 'admin' | 'agent' | 'customer';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
}

export interface Session {
  accessToken: string;
  user: User;
  tenant: Tenant;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: Record<string, string[]>,
  ) {
    super(message);
  }
}

/** JSON fetch against the API. Same-origin, so the httpOnly refresh cookie travels automatically. */
export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = Array.isArray(data.message) ? data.message.join(', ') : data.message;
    throw new ApiError(res.status, message || `Request failed (${res.status})`, data.details);
  }
  return data as T;
}

export const getHealth = () => api<Health>('/health');

// ---- Tickets ----

export const TICKET_STATUSES = ['open', 'in_progress', 'waiting_on_customer', 'resolved', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const TICKET_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

/** Mirrors packages/shared STATUS_TRANSITIONS (the API enforces it). */
export const STATUS_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  open: ['in_progress', 'waiting_on_customer', 'resolved', 'closed'],
  in_progress: ['waiting_on_customer', 'resolved', 'closed', 'open'],
  waiting_on_customer: ['in_progress', 'resolved', 'closed'],
  resolved: ['closed', 'open'],
  closed: ['open'],
};

export interface UserRef {
  id: string;
  name: string;
}

export interface TicketSummary {
  id: string;
  number: number;
  key: string;
  title: string;
  status: TicketStatus;
  priority: TicketPriority;
  category: string | null;
  createdBy: UserRef;
  assignee: UserRef | null;
  dueAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TicketComment {
  id: string;
  body: string;
  isInternal: boolean;
  author: UserRef & { role: Role };
  createdAt: string;
}

export interface TicketEvent {
  id: string;
  type: string;
  oldValue: string | null;
  newValue: string | null;
  actor: UserRef | null;
  createdAt: string;
}

export interface TicketDetail extends TicketSummary {
  description: string;
  comments: TicketComment[];
  events: TicketEvent[];
}

export interface TicketPage {
  items: TicketSummary[];
  page: number;
  pageSize: number;
  total: number;
}

// ---- Knowledge base ----

export type KbStatus = 'draft' | 'published';
export type EmbeddingStatus = 'none' | 'pending' | 'ready' | 'failed';

export interface ArticleSummary {
  id: string;
  title: string;
  status: KbStatus;
  embeddingStatus: EmbeddingStatus;
  authorName: string | null;
  updatedAt: string;
}

export interface Article extends ArticleSummary {
  body: string;
  chunkCount: number;
  /** Staff only: which model indexed it ("mock:..." = offline keyword stand-in). */
  embeddingModel: string | null;
  embeddingError: string | null;
}

/** True for outputs/vectors made by the offline stand-in rather than OpenAI. */
export const isOfflineModel = (model: string | null | undefined) => !!model && model.startsWith('mock:');

export interface ArticlePage {
  items: ArticleSummary[];
  page: number;
  pageSize: number;
  total: number;
}

export interface SearchHit {
  articleId: string;
  title: string;
  snippet: string;
  score: number;
}

// ---- Dashboard ----

export interface DashboardStats {
  generatedAt: string;
  cached: boolean;
  scope: 'company' | 'mine';
  kpis: {
    open: number;
    unassigned: number;
    overdue: number;
    urgent: number;
    createdLast30Days: number;
    total: number;
    avgFirstResponseHours: number | null;
    avgResolutionHours: number | null;
  };
  byStatus: { status: TicketStatus; count: number }[];
  openByPriority: { priority: TicketPriority; count: number }[];
  perDay: { day: string; created: number; resolved: number }[];
  agents?: { id: string; name: string; role: Role; open: number; highPriority: number; resolvedLast30Days: number }[];
  ai?: { tokensToday: number; dailyBudget: number; summariesLast30Days: number; repliesLast30Days: number };
  kb?: { published: number; drafts: number };
}

// ---- AI assistant ----

export interface AiOutput {
  id: string;
  kind: 'summary' | 'reply';
  content: string;
  bullets?: string[];
  sources: { articleId: string; title: string; score: number }[];
  confidence?: 'high' | 'medium' | 'low';
  model: string;
  tokensUsed: number;
  stale: boolean;
  createdAt: string;
}

export interface AiRequestResult {
  status: 'done' | 'queued';
  jobId?: string;
  output?: AiOutput;
}

export interface AiJob {
  jobId: string;
  state: string;
  output?: AiOutput;
  error?: string;
}

export interface AssignableUser {
  id: string;
  name: string;
  role: Role;
}
