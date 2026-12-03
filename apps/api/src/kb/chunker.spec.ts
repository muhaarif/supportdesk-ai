import { chunkText } from './chunker';

const para = (word: string, n: number) => Array.from({ length: n }, (_, i) => `${word}${i}.`).join(' ');

describe('chunkText', () => {
  it('returns nothing for empty text and one chunk for short text', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText('   \n\n  ')).toEqual([]);
    const [only, ...rest] = chunkText('Short article.\n\nSecond paragraph.');
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ index: 0, content: 'Short article.\n\nSecond paragraph.' });
    expect(only.tokenCount).toBeGreaterThan(0);
  });

  it('keeps every chunk within the size limit', () => {
    const text = [para('alpha', 80), para('beta', 80), para('gamma', 80), para('delta', 80)].join('\n\n');
    const chunks = chunkText(text, { maxChars: 500, overlapChars: 50 });
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(c.content.length).toBeLessThanOrEqual(500);
    expect(chunks.map((c) => c.index)).toEqual(chunks.map((_, i) => i));
  });

  it('loses no text and overlaps neighbouring chunks', () => {
    const text = [para('one', 40), para('two', 40), para('three', 40)].join('\n\n');
    const chunks = chunkText(text, { maxChars: 300, overlapChars: 40 });
    const joined = chunks.map((c) => c.content).join(' ');
    for (const word of text.split(/\s+/)) expect(joined).toContain(word);
    for (let i = 1; i < chunks.length; i++) {
      const prevTail = chunks[i - 1].content.slice(-20);
      expect(chunks[i].content).toContain(prevTail.slice(prevTail.indexOf(' ') + 1));
    }
  });

  it('splits a single huge word-run at word boundaries', () => {
    const text = Array.from({ length: 1000 }, () => 'word').join(' ');
    const chunks = chunkText(text, { maxChars: 400, overlapChars: 0 });
    for (const c of chunks) {
      expect(c.content.length).toBeLessThanOrEqual(400);
      expect(c.content).not.toMatch(/^\s|\s$/);
    }
  });
});
