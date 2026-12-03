import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { EmbeddingStatus, KbStatus, SearchHit } from '../api';
import { useAuth } from '../auth';

const badge = 'inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium';

export function KbStatusBadge({ status }: { status: KbStatus }) {
  return status === 'published' ? (
    <span className={`${badge} bg-green-100 text-green-800`}>Published</span>
  ) : (
    <span className={`${badge} bg-slate-200 text-slate-700`}>Draft</span>
  );
}

const INDEX_LABEL: Record<EmbeddingStatus, [string, string]> = {
  none: ['Not indexed', 'bg-slate-100 text-slate-500'],
  pending: ['Indexing…', 'bg-amber-100 text-amber-800'],
  ready: ['Searchable', 'bg-sky-100 text-sky-800'],
  failed: ['Indexing failed', 'bg-red-100 text-red-800'],
};

export function IndexBadge({ status }: { status: EmbeddingStatus }) {
  const [label, style] = INDEX_LABEL[status];
  return <span className={`${badge} ${style}`}>{label}</span>;
}

/** Debounces a changing value (e.g. a search box) so we don't call the API on every key press. */
export function useDebounced<T>(value: T, ms = 400): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/** Semantic search over published articles. */
export function useKbSearch(query: string, limit = 5) {
  const { request } = useAuth();
  const q = useDebounced(query.trim());
  return useQuery({
    queryKey: ['kb-search', q, limit],
    queryFn: () => request<SearchHit[]>('/kb/search', { method: 'POST', body: { query: q, limit } }),
    enabled: q.length >= 3,
    staleTime: 60_000,
  });
}

export function SearchHits({ hits }: { hits: SearchHit[] }) {
  return (
    <ul className="space-y-2">
      {hits.map((h) => (
        <li key={h.articleId} className="rounded border bg-white p-3">
          <div className="flex items-center justify-between gap-2">
            <Link to={`/kb/${h.articleId}`} className="font-medium text-blue-700 hover:underline">
              {h.title}
            </Link>
            <span className="text-xs text-slate-500" title="Similarity">
              {Math.round(h.score * 100)}% match
            </span>
          </div>
          <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-slate-600">{h.snippet}</p>
        </li>
      ))}
    </ul>
  );
}
