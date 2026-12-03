/** BullMQ queue and job names shared by the API (producer) and the worker (consumer). */
export const AI_QUEUE = 'ai';

export const AiJob = {
  EmbedArticle: 'kb.embed',
  SummarizeTicket: 'ticket.summary',
  SuggestReply: 'ticket.suggest-reply',
} as const;

export type AiJobName = (typeof AiJob)[keyof typeof AiJob];

/** Every job carries its tenant so the worker can open a tenant-scoped transaction. */
export interface AiJobData {
  tenantId: string;
  ticketId?: string;
  articleId?: string;
  /** Article updatedAt (ISO) when queued; the worker skips the job if the article changed since. */
  version?: string;
  requestedBy: string;
}
