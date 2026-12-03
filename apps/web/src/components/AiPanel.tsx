import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { isOfflineModel, type AiJob, type AiOutput, type AiRequestResult } from '../api';
import { useAuth, type RequestFn } from '../auth';
import { formatDate, secondaryButtonClass } from './ticket-ui';

type Kind = 'summary' | 'reply';

const PATH: Record<Kind, string> = { summary: 'summary', reply: 'suggest-reply' };

/** Starts generation and, if it was queued, polls the job until the worker finishes. */
async function generate(request: RequestFn, ticketId: string, kind: Kind, regenerate: boolean): Promise<AiOutput> {
  const res = await request<AiRequestResult>(`/tickets/${ticketId}/ai/${PATH[kind]}`, {
    method: 'POST',
    body: { regenerate },
  });
  if (res.status === 'done' && res.output) return res.output;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, i < 5 ? 500 : 1500));
    const job = await request<AiJob>(`/ai/jobs/${encodeURIComponent(res.jobId!)}`);
    if (job.state === 'completed' && job.output) return job.output;
    if (job.state === 'failed') throw new Error(job.error ?? 'Generation failed');
  }
  throw new Error('The assistant is taking too long. Try again in a moment.');
}

function useGenerator(ticketId: string, kind: Kind) {
  const { request } = useAuth();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (regenerate = false) => {
    setBusy(true);
    setError(null);
    try {
      const output = await generate(request, ticketId, kind, regenerate);
      queryClient.setQueryData<{ summary: AiOutput | null; reply: AiOutput | null }>(['ticket-ai', ticketId], (old) => ({
        summary: old?.summary ?? null,
        reply: old?.reply ?? null,
        [kind]: { ...output, stale: false },
      }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error };
}

const CONFIDENCE_STYLE = {
  high: 'bg-green-100 text-green-800',
  medium: 'bg-amber-100 text-amber-800',
  low: 'bg-red-100 text-red-800',
} as const;

/** Staff-only panel: AI summary of the thread and a knowledge-base-grounded reply draft. */
export function AiPanel({ ticketId, onUseReply }: { ticketId: string; onUseReply: (text: string) => void }) {
  const { request } = useAuth();
  const { data } = useQuery({
    queryKey: ['ticket-ai', ticketId],
    queryFn: () => request<{ summary: AiOutput | null; reply: AiOutput | null }>(`/tickets/${ticketId}/ai`),
  });
  const summary = useGenerator(ticketId, 'summary');
  const reply = useGenerator(ticketId, 'reply');
  const s = data?.summary;
  const r = data?.reply;

  return (
    <div className="space-y-4 rounded border border-indigo-200 bg-indigo-50/50 p-4 text-sm">
      <h3 className="font-semibold text-indigo-900">AI assistant</h3>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium">Summary</span>
          <button className={secondaryButtonClass} disabled={summary.busy} onClick={() => void summary.run(!!s && !s.stale)}>
            {summary.busy ? 'Summarizing…' : s ? (s.stale ? 'Update' : 'Regenerate') : 'Summarize'}
          </button>
        </div>
        {summary.error && <p className="text-red-600">{summary.error}</p>}
        {s && (
          <>
            {s.stale && <p className="text-xs text-amber-700">The ticket changed since this summary.</p>}
            <ul className="list-disc space-y-1 pl-5">
              {(s.bullets ?? s.content.split('\n')).map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="space-y-2 border-t border-indigo-200 pt-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium">Suggested reply</span>
          <button className={secondaryButtonClass} disabled={reply.busy} onClick={() => void reply.run(!!r && !r.stale)}>
            {reply.busy ? 'Drafting…' : r ? (r.stale ? 'Update' : 'Regenerate') : 'Suggest reply'}
          </button>
        </div>
        {reply.error && <p className="text-red-600">{reply.error}</p>}
        {r && (
          <>
            {r.stale && <p className="text-xs text-amber-700">New messages arrived since this draft.</p>}
            <p className="whitespace-pre-wrap rounded border bg-white p-2">{r.content}</p>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              {r.confidence && (
                <span className={`rounded px-1.5 py-0.5 ${CONFIDENCE_STYLE[r.confidence]}`}>{r.confidence} confidence</span>
              )}
              {r.sources.length > 0 ? (
                <span>
                  Based on:{' '}
                  {r.sources.map((src, i) => (
                    <span key={src.articleId}>
                      {i > 0 && ', '}
                      <Link to={`/kb/${src.articleId}`} className="text-blue-700 underline">
                        {src.title}
                      </Link>
                    </span>
                  ))}
                </span>
              ) : (
                <span>No matching help article; review carefully.</span>
              )}
            </div>
            <button className={secondaryButtonClass} onClick={() => onUseReply(r.content)}>
              Use this reply
            </button>
          </>
        )}
      </section>

      {(s || r) && (
        <p className="text-xs text-slate-500">
          {isOfflineModel((r ?? s)!.model)
            ? 'Made by the offline stand-in (OpenAI unavailable or not configured)'
            : `Generated by ${(r ?? s)!.model}`}{' '}
          · {formatDate((r ?? s)!.createdAt)}. AI drafts are never sent automatically.
        </p>
      )}
    </div>
  );
}
