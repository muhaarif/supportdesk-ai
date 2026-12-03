import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, isOfflineModel, type Article, type ArticlePage } from '../api';
import { useAuth } from '../auth';
import { IndexBadge, KbStatusBadge, SearchHits, useKbSearch } from '../components/kb-ui';
import { buttonClass, formatDate, inputClass, secondaryButtonClass } from '../components/ticket-ui';

export function KbPage() {
  const { session, request } = useAuth();
  const isStaff = session?.user.role !== 'customer';
  const isAdmin = session?.user.role === 'admin';
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [reindexMsg, setReindexMsg] = useState<string | null>(null);
  const search = useKbSearch(query, 5);

  // Re-embeds every published article: after adding OpenAI credit, or switching models.
  const reindex = useMutation({
    mutationFn: () => request<{ queued: number }>('/kb/reindex', { method: 'POST' }),
    onSuccess: (r) => {
      setReindexMsg(`Re-indexing ${r.queued} article(s)…`);
      void queryClient.invalidateQueries({ queryKey: ['kb-articles'] });
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['kb-articles'] }), 5000);
    },
  });

  const { data, error } = useQuery({
    queryKey: ['kb-articles', page],
    queryFn: () => request<ArticlePage>(`/kb/articles?page=${page}&pageSize=20`),
    placeholderData: keepPreviousData,
  });

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">Knowledge base</h2>
        <div className="flex items-center gap-2">
          {reindexMsg && <span className="text-sm text-slate-500">{reindexMsg}</span>}
          {isAdmin && (
            <button
              className={secondaryButtonClass}
              disabled={reindex.isPending}
              title="Rebuild the search index for all published articles (e.g. after adding OpenAI credit)"
              onClick={() => reindex.mutate()}
            >
              Re-index all
            </button>
          )}
          {isStaff && (
            <Link to="/kb/new" className={buttonClass}>
              New article
            </Link>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <input
          aria-label="Search the knowledge base"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Describe your problem, e.g. “I never get the password reset email”"
          className={`${inputClass} w-full py-2`}
        />
        {query.trim().length >= 3 && (
          <div>
            {search.isFetching && <p className="text-sm text-slate-500">Searching…</p>}
            {search.error && <p className="text-sm text-red-600">{(search.error as Error).message}</p>}
            {search.data && search.data.length === 0 && (
              <p className="text-sm text-slate-500">No matching articles.</p>
            )}
            {search.data && search.data.length > 0 && <SearchHits hits={search.data} />}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="font-semibold">{isStaff ? 'All articles' : 'Articles'}</h3>
        {error && <p className="text-red-600">{(error as Error).message}</p>}
        <ul className="divide-y rounded border bg-white">
          {data?.items.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <Link to={`/kb/${a.id}`} className="font-medium text-blue-700 hover:underline">
                {a.title}
              </Link>
              {isStaff && <KbStatusBadge status={a.status} />}
              {isStaff && a.status === 'published' && <IndexBadge status={a.embeddingStatus} />}
              <span className="ml-auto text-xs text-slate-500">Updated {formatDate(a.updatedAt)}</span>
            </li>
          ))}
          {data && data.items.length === 0 && <li className="px-3 py-6 text-center text-slate-500">No articles yet.</li>}
        </ul>
        {data && data.total > data.pageSize && (
          <div className="flex justify-end gap-2">
            <button className={secondaryButtonClass} disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <button
              className={secondaryButtonClass}
              disabled={page * data.pageSize >= data.total}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

export function KbArticlePage() {
  const { id = '' } = useParams();
  const { session, request } = useAuth();
  const role = session?.user.role;
  const { data: a, error, isLoading } = useQuery({
    queryKey: ['kb-article', id],
    queryFn: () => request<Article>(`/kb/articles/${id}`),
    // Poll while the worker is indexing it.
    refetchInterval: (q) => (q.state.data?.embeddingStatus === 'pending' ? 2000 : false),
  });

  if (isLoading) return <p className="text-slate-500">Loading article…</p>;
  if (error || !a) return <p className="text-red-600">{(error as Error)?.message ?? 'Not found'}</p>;

  const canEdit = role === 'admin' || (role === 'agent' && a.status === 'draft');

  return (
    <article className="mx-auto max-w-3xl space-y-4">
      <Link to="/kb" className="text-sm text-blue-700 hover:underline">
        ← Knowledge base
      </Link>
      <header className="space-y-2">
        <h2 className="text-2xl font-semibold">{a.title}</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
          {role !== 'customer' && <KbStatusBadge status={a.status} />}
          {role !== 'customer' && a.status === 'published' && <IndexBadge status={a.embeddingStatus} />}
          {role !== 'customer' && a.embeddingStatus === 'ready' && (
            <span>
              {a.chunkCount} passage(s) indexed
              {isOfflineModel(a.embeddingModel) ? ' with offline keyword matching' : ' with OpenAI'}
            </span>
          )}
          <span>
            {a.authorName ? `By ${a.authorName} · ` : ''}Updated {formatDate(a.updatedAt)}
          </span>
          {canEdit && (
            <Link to={`/kb/${a.id}/edit`} className={`${secondaryButtonClass} ml-auto`}>
              Edit
            </Link>
          )}
        </div>
        {a.embeddingError && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{a.embeddingError}</p>}
      </header>
      <div className="whitespace-pre-wrap rounded border bg-white p-4 leading-relaxed">{a.body}</div>
    </article>
  );
}

export function KbEditPage() {
  const { id } = useParams();
  const isNew = !id;
  const { session, request } = useAuth();
  const isAdmin = session?.user.role === 'admin';
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: existing, isLoading } = useQuery({
    queryKey: ['kb-article', id],
    queryFn: () => request<Article>(`/kb/articles/${id}`),
    enabled: !isNew,
  });

  const save = useMutation({
    mutationFn: (body: { title: string; body: string; status: string }) =>
      isNew
        ? request<Article>('/kb/articles', { method: 'POST', body })
        : request<Article>(`/kb/articles/${id}`, { method: 'PATCH', body }),
    onSuccess: (article) => {
      queryClient.setQueryData(['kb-article', article.id], article);
      void queryClient.invalidateQueries({ queryKey: ['kb-articles'] });
      navigate(`/kb/${article.id}`);
    },
  });

  const remove = useMutation({
    mutationFn: () => request<void>(`/kb/articles/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['kb-articles'] });
      navigate('/kb');
    },
  });

  if (!isNew && isLoading) return <p className="text-slate-500">Loading…</p>;

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    save.mutate({
      title: String(f.get('title')),
      body: String(f.get('body')),
      status: isAdmin ? String(f.get('status')) : 'draft',
    });
  };
  const details = save.error instanceof ApiError ? save.error.details : undefined;

  return (
    <section className="mx-auto max-w-3xl space-y-4">
      <Link to={isNew ? '/kb' : `/kb/${id}`} className="text-sm text-blue-700 hover:underline">
        ← Back
      </Link>
      <h2 className="text-xl font-semibold">{isNew ? 'New article' : 'Edit article'}</h2>
      <form onSubmit={onSubmit} className="space-y-4 rounded border bg-white p-4">
        <label className="block space-y-1">
          <span className="text-sm font-medium">Title</span>
          <input name="title" required minLength={3} defaultValue={existing?.title} className={`${inputClass} w-full`} />
          {details?.title && <span className="text-xs text-red-600">{details.title.join(', ')}</span>}
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Content</span>
          <textarea name="body" required rows={16} defaultValue={existing?.body} className={`${inputClass} w-full font-mono`} />
          <span className="block text-xs text-slate-500">
            Separate sections with blank lines; long articles are split into passages for search.
          </span>
        </label>
        {isAdmin ? (
          <label className="block space-y-1">
            <span className="text-sm font-medium">Status</span>
            <select name="status" defaultValue={existing?.status ?? 'draft'} className={inputClass}>
              <option value="draft">Draft (staff only)</option>
              <option value="published">Published (visible and searchable)</option>
            </select>
          </label>
        ) : (
          <p className="text-sm text-slate-500">Saved as a draft. An admin publishes it.</p>
        )}
        {save.error && <p className="text-sm text-red-600">{save.error.message}</p>}
        <div className="flex gap-2">
          <button disabled={save.isPending} className={buttonClass}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
          {!isNew && isAdmin && (
            <button
              type="button"
              className={`${secondaryButtonClass} ml-auto text-red-700`}
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm('Delete this article permanently?')) remove.mutate();
              }}
            >
              Delete
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
