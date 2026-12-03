import { EMBEDDING_DIMENSIONS, type LlmProvider } from './llm-provider';

const STOPWORDS = new Set(
  'a an and are as at be but by can do for from has have how i if in is it its me my no not of on or our so that the their them then there they this to was we what when where which who why will with you your'.split(
    ' ',
  ),
);

/** Very small suffix stripper so "arrives", "arriving" and "arrived" share a feature. */
function stem(word: string): string {
  for (const suffix of ['ing', 'ed', 'es', 's']) {
    if (word.length > suffix.length + 2 && word.endsWith(suffix)) return word.slice(0, -suffix.length);
  }
  return word;
}

/** 32-bit FNV-1a hash. */
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !STOPWORDS.has(w)).map(stem);
}

/**
 * Offline embedding provider: hashes words and word pairs into a fixed-size vector
 * ("feature hashing"). Similar wording gives similar vectors, so search works without an
 * API key and tests are deterministic. It matches words, not meaning; use OpenAI for that.
 */
export class MockLlmProvider implements LlmProvider {
  readonly name = 'mock';
  readonly embeddingModel = 'mock:feature-hash-v1';
  /** No chat(): summaries and replies use the rule-based fallback assistant. */
  readonly chatModel = 'mock:extractive-v1';
  readonly defaultMinScore = 0.1;

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => this.embedOne(t));
  }

  private embedOne(text: string): number[] {
    const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
    const words = tokenize(text);
    const add = (feature: string, weight: number) => {
      const h = fnv1a(feature);
      v[h % EMBEDDING_DIMENSIONS] += (h & 0x80000000 ? -1 : 1) * weight;
    };
    words.forEach((w, i) => {
      add(w, 1);
      if (i > 0) add(`${words[i - 1]} ${w}`, 0.5);
    });
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  }
}
