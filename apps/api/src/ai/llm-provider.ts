/** Vector size stored in kb_chunks.embedding (vector(1536)). */
export const EMBEDDING_DIMENSIONS = 1536;

export interface ChatRequest {
  system: string;
  user: string;
  /** Ask the model for a single JSON object. */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
}

export interface ChatResult {
  content: string;
  tokensUsed: number;
}

/**
 * Everything the app needs from a language-model vendor. Swap vendors (OpenAI, Claude,
 * a local model) by adding an implementation; nothing else in the app imports a vendor SDK.
 */
export interface LlmProvider {
  readonly name: string;
  /**
   * Identifies the vector space (vendor + model). Stored with each article's chunks so
   * vectors from different models are never compared; switching models needs a reindex.
   */
  readonly embeddingModel: string;
  /** Label stored with each AI output (summary/reply) for auditing and cache keys. */
  readonly chatModel: string;
  /** Similarity below which a search hit is treated as unrelated (model dependent). */
  readonly defaultMinScore: number;
  /** Returns one EMBEDDING_DIMENSIONS-long, unit-length vector per input text. */
  embed(texts: string[]): Promise<number[][]>;
  /**
   * Text generation. Optional: providers without it (the offline mock) fall back to
   * rule-based summaries and template replies built from knowledge-base passages.
   */
  chat?(request: ChatRequest): Promise<ChatResult>;
}
