import { Logger } from '@nestjs/common';
import { EMBEDDING_DIMENSIONS, type ChatRequest, type ChatResult, type LlmProvider } from './llm-provider';

const BATCH_SIZE = 100;

/** OpenAI over plain HTTPS (no SDK). Retries are left to BullMQ for background jobs. */
export class OpenAiProvider implements LlmProvider {
  readonly name = 'openai';
  readonly embeddingModel: string;
  readonly chatModel: string;
  readonly defaultMinScore = 0.3;
  private readonly logger = new Logger(OpenAiProvider.name);

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly chatModelName: string,
    private readonly baseUrl = 'https://api.openai.com/v1',
  ) {
    this.embeddingModel = `openai:${model}:${EMBEDDING_DIMENSIONS}`;
    this.chatModel = `openai:${chatModelName}`;
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.chatModelName,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
        temperature: req.temperature ?? 0.2,
        max_tokens: req.maxTokens ?? 800,
        ...(req.json ? { response_format: { type: 'json_object' } } : {}),
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      this.logger.warn(`chat failed: ${res.status} ${detail.slice(0, 200)}`);
      throw new Error(`OpenAI chat request failed (${res.status})`);
    }
    const json = (await res.json()) as {
      choices: { message: { content: string | null } }[];
      usage?: { total_tokens?: number };
    };
    return { content: json.choices[0]?.message.content ?? '', tokensUsed: json.usage?.total_tokens ?? 0 };
  }

  async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE);
      const res = await fetch(`${this.baseUrl}/embeddings`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
        // `dimensions` pins the size so text-embedding-3-large also fits vector(1536).
        body: JSON.stringify({ model: this.model, input: batch, dimensions: EMBEDDING_DIMENSIONS }),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        this.logger.warn(`embeddings failed: ${res.status} ${detail.slice(0, 200)}`);
        throw new Error(`OpenAI embeddings request failed (${res.status})`);
      }
      const json = (await res.json()) as { data: { index: number; embedding: number[] }[] };
      json.data.sort((a, b) => a.index - b.index).forEach((d) => out.push(d.embedding));
    }
    return out;
  }
}
