import type Redis from 'ioredis';
import { AiRouter, PAUSE_KEY } from './ai-router';
import type { ChatRequest, LlmProvider } from './llm-provider';
import { MockLlmProvider } from './mock-provider';

/** Minimal in-memory stand-in for the Redis calls the router makes. */
function fakeRedis() {
  const store = new Map<string, { value: string; expires: number }>();
  return {
    store,
    async exists(key: string) {
      const e = store.get(key);
      return e && e.expires > Date.now() ? 1 : 0;
    },
    async set(key: string, value: string, _px: string, ms: number) {
      store.set(key, { value, expires: Date.now() + ms });
      return 'OK';
    },
  };
}

function fakeOpenAi(fail: string | null) {
  const calls = { embed: 0, chat: 0 };
  const provider: LlmProvider = {
    name: 'openai',
    embeddingModel: 'openai:test-embed',
    chatModel: 'openai:test-chat',
    defaultMinScore: 0.3,
    async embed(texts: string[]) {
      calls.embed++;
      if (fail) throw new Error(fail);
      return texts.map(() => [1, 0, 0]);
    },
    async chat(_req: ChatRequest) {
      calls.chat++;
      if (fail) throw new Error(fail);
      return { content: '{"bullets":["ok"]}', tokensUsed: 42 };
    },
  };
  return { provider, calls };
}

const make = (primary: LlmProvider | null, redis = fakeRedis()) => ({
  router: new AiRouter(primary, new MockLlmProvider(), redis as unknown as Redis),
  redis,
});

describe('AiRouter', () => {
  it('uses OpenAI when it works', async () => {
    const { provider } = fakeOpenAi(null);
    const { router } = make(provider);
    expect(await router.embedDocuments(['x'])).toEqual({ vectors: [[1, 0, 0]], model: 'openai:test-embed' });
    expect(await router.chat({ system: 's', user: 'u' })).toMatchObject({ tokensUsed: 42, model: 'openai:test-chat' });
    expect(await router.currentChatModel()).toBe('openai:test-chat');
  });

  it('falls back to the offline stand-in when OpenAI is out of credit', async () => {
    const { provider, calls } = fakeOpenAi('OpenAI embeddings request failed (429)');
    const { router, redis } = make(provider);

    const res = await router.embedDocuments(['reset password email']);
    expect(res.model).toBe('mock:feature-hash-v1');
    expect(res.vectors[0]).toHaveLength(1536);
    expect(redis.store.has(PAUSE_KEY)).toBe(true);

    // While paused, OpenAI isn't called at all.
    await router.embedDocuments(['again']);
    expect(await router.chat({ system: 's', user: 'u' })).toBeNull();
    expect(calls).toEqual({ embed: 1, chat: 0 });
    expect(await router.currentChatModel()).toBe('mock:extractive-v1');
  });

  it('shares the pause with other processes through Redis', async () => {
    const shared = fakeRedis();
    const worker = make(fakeOpenAi('OpenAI chat request failed (401)').provider, shared).router;
    const api = make(fakeOpenAi(null).provider, shared).router;
    expect(await worker.chat({ system: 's', user: 'u' })).toBeNull();
    expect(await api.currentChatModel()).toBe('mock:extractive-v1');
  });

  it('pauses briefly for network errors and longer for quota or auth errors', async () => {
    const r1 = make(fakeOpenAi('fetch failed').provider);
    await r1.router.embedDocuments(['x']);
    const short = r1.redis.store.get(PAUSE_KEY)!.expires - Date.now();
    const r2 = make(fakeOpenAi('OpenAI embeddings request failed (429)').provider);
    await r2.router.embedDocuments(['x']);
    const long = r2.redis.store.get(PAUSE_KEY)!.expires - Date.now();
    expect(short).toBeLessThanOrEqual(30_000);
    expect(long).toBeGreaterThan(4 * 60_000);
  });

  it('embeds a query only in the space the article vectors live in', async () => {
    const { router } = make(fakeOpenAi('OpenAI embeddings request failed (429)').provider);
    expect(await router.embedQuery('q', 'openai:test-embed')).toBeNull(); // OpenAI down
    expect(await router.embedQuery('q', 'mock:feature-hash-v1')).toHaveLength(1536);
    expect(await router.embedQuery('q', 'openai:retired-model')).toBeNull();
    expect(router.minScoreFor('openai:retired-model')).toBeNull();
  });

  it('works offline-only when no key is configured', async () => {
    const { router } = make(null);
    expect((await router.embedDocuments(['x'])).model).toBe('mock:feature-hash-v1');
    expect(await router.chat({ system: 's', user: 'u' })).toBeNull();
    expect(router.knownEmbeddingModels()).toEqual(['mock:feature-hash-v1']);
  });
});
