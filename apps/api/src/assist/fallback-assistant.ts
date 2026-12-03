import type { Passage } from './prompts';
import type { TicketContext } from './ticket-context';

/**
 * Rule-based assistant used when the LLM provider has no chat model (offline mock).
 * It never invents content: summaries are extracted from the ticket, replies quote the
 * best-matching knowledge-base passage.
 */

const STATUS_TEXT: Record<string, string> = {
  open: 'open',
  in_progress: 'in progress',
  waiting_on_customer: 'waiting on the customer',
  resolved: 'resolved',
  closed: 'closed',
};

/** First `n` sentences of a text, collapsed to one line. */
export function firstSentences(text: string, n: number, maxChars = 280): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const sentences = flat.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [flat];
  const out = sentences.slice(0, n).join('').trim();
  return out.length > maxChars ? `${out.slice(0, maxChars - 1).trimEnd()}…` : out;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'there';

export function fallbackSummary(ctx: TicketContext): string[] {
  const publicMsgs = ctx.messages.filter((m) => !m.isInternal);
  const staffReplies = publicMsgs.filter((m) => m.authorRole !== 'customer');
  const customerReplies = publicMsgs.filter((m) => m.authorRole === 'customer');
  const notes = ctx.messages.filter((m) => m.isInternal);
  const last = publicMsgs.at(-1);

  const bullets = [`Issue: ${ctx.title}. ${firstSentences(ctx.description, 1)}`];

  if (publicMsgs.length === 0) {
    bullets.push('Conversation: no replies yet.');
  } else {
    bullets.push(
      `Conversation: ${staffReplies.length} support repl${staffReplies.length === 1 ? 'y' : 'ies'} and ` +
        `${customerReplies.length} customer repl${customerReplies.length === 1 ? 'y' : 'ies'}; ` +
        `latest from ${last!.authorName}: "${firstSentences(last!.body, 1, 140)}"`,
    );
  }
  if (notes.length) {
    bullets.push(`Internal notes (${notes.length}): latest says "${firstSentences(notes.at(-1)!.body, 1, 140)}"`);
  }
  bullets.push(
    `State: ${STATUS_TEXT[ctx.status] ?? ctx.status}, ${ctx.priority} priority, ` +
      (ctx.assigneeName ? `assigned to ${ctx.assigneeName}.` : 'not assigned.'),
  );

  let next: string;
  if (ctx.status === 'closed') next = 'None; the ticket is closed.';
  else if (ctx.status === 'resolved') next = 'Confirm the fix with the customer, then close the ticket.';
  else if (ctx.status === 'waiting_on_customer') next = "Wait for the customer's reply.";
  else if (!ctx.assigneeName) next = 'Assign an agent.';
  else if (staffReplies.length === 0) next = 'Send a first response to the customer.';
  else if (last?.authorRole === 'customer') next = "Answer the customer's latest message.";
  else next = 'Follow up on the last support reply.';
  bullets.push(`Next step: ${next}`);
  return bullets;
}

export function fallbackReply(
  ctx: TicketContext,
  sources: Passage[],
  agentName: string,
): { reply: string; usedSources: number[]; confidence: 'high' | 'medium' | 'low' } {
  const hello = `Hi ${firstName(ctx.requesterName)},`;
  const signOff = `Best regards,\n${agentName}`;
  const top = sources[0];

  if (!top) {
    return {
      reply: [
        hello,
        `Thanks for contacting us about "${ctx.title}". We're looking into it now.`,
        'To help us resolve it quickly, could you share any error messages or screenshots, and when the problem started?',
        signOff,
      ].join('\n\n'),
      usedSources: [],
      confidence: 'low',
    };
  }

  // The passage starts with the article title; skip it so the quote reads naturally.
  const passage = top.snippet.startsWith(top.title) ? top.snippet.slice(top.title.length) : top.snippet;
  return {
    reply: [
      hello,
      `Thanks for reaching out about "${ctx.title}".`,
      firstSentences(passage, 3, 450),
      `There's more detail in our help article "${top.title}".`,
      "If that doesn't solve it, just reply here and we'll take a closer look.",
      signOff,
    ].join('\n\n'),
    usedSources: [1],
    confidence: top.score >= 0.5 ? 'medium' : 'low',
  };
}
