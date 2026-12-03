export interface Chunk {
  index: number;
  content: string;
  /** Rough estimate (~4 characters per token for English). */
  tokenCount: number;
}

export interface ChunkOptions {
  /** ~2000 chars ≈ 500 tokens: small enough to be specific, big enough to keep context. */
  maxChars: number;
  /** Text repeated from the end of the previous chunk so ideas spanning a boundary survive. */
  overlapChars: number;
}

const DEFAULTS: ChunkOptions = { maxChars: 2000, overlapChars: 200 };

const estimateTokens = (s: string) => Math.ceil(s.length / 4);

/** Splits a too-long piece at sentence ends, then at word boundaries. */
function splitLong(piece: string, limit: number): string[] {
  if (piece.length <= limit) return [piece];
  const out: string[] = [];
  let current = '';
  for (const sentence of piece.split(/(?<=[.!?])\s+/)) {
    if (sentence.length > limit) {
      if (current) out.push(current);
      current = '';
      let rest = sentence;
      while (rest.length > limit) {
        const cut = rest.lastIndexOf(' ', limit);
        const at = cut > limit / 2 ? cut : limit;
        out.push(rest.slice(0, at).trim());
        rest = rest.slice(at).trim();
      }
      current = rest;
    } else if (current && current.length + 1 + sentence.length > limit) {
      out.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) out.push(current);
  return out;
}

/** Last `n` characters of `s`, starting at a word boundary. */
function tail(s: string, n: number): string {
  if (s.length <= n) return s;
  const t = s.slice(-n);
  const space = t.indexOf(' ');
  return space >= 0 ? t.slice(space + 1) : t;
}

/**
 * Splits article text into overlapping chunks for embedding. Paragraph boundaries are kept
 * where possible; long paragraphs are split by sentence.
 */
export function chunkText(text: string, options: Partial<ChunkOptions> = {}): Chunk[] {
  const { maxChars, overlapChars } = { ...DEFAULTS, ...options };
  const pieceLimit = Math.max(100, maxChars - overlapChars - 2);

  const pieces = text
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .flatMap((p) => splitLong(p, pieceLimit));

  const chunks: string[] = [];
  let current = '';
  for (const piece of pieces) {
    if (current && current.length + 2 + piece.length > maxChars) {
      chunks.push(current);
      current = overlapChars > 0 ? `${tail(current, overlapChars)}\n\n${piece}` : piece;
    } else {
      current = current ? `${current}\n\n${piece}` : piece;
    }
  }
  if (current) chunks.push(current);

  return chunks.map((content, index) => ({ index, content, tokenCount: estimateTokens(content) }));
}
