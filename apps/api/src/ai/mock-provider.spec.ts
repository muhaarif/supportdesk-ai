import { EMBEDDING_DIMENSIONS } from './llm-provider';
import { MockLlmProvider, tokenize } from './mock-provider';

const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

describe('MockLlmProvider', () => {
  const llm = new MockLlmProvider();

  it('returns unit-length vectors of the stored dimension', async () => {
    const [v] = await llm.embed(['Reset your password from the settings page']);
    expect(v).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(Math.hypot(...v)).toBeCloseTo(1, 6);
  });

  it('is deterministic', async () => {
    const [a] = await llm.embed(['Billing and invoices']);
    const [b] = await llm.embed(['Billing and invoices']);
    expect(a).toEqual(b);
  });

  it('ranks text with shared words above unrelated text', async () => {
    const [query, password, shipping] = await llm.embed([
      'my password reset email never arrives',
      'How to reset your password: we send a reset email that arrives within minutes',
      'Shipping times for international orders and customs fees',
    ]);
    expect(cosine(query, password)).toBeGreaterThan(0.3);
    expect(cosine(query, password)).toBeGreaterThan(cosine(query, shipping) + 0.2);
  });

  it('ignores stop words and folds simple suffixes', () => {
    expect(tokenize('The invoices are arriving')).toEqual(['invoic', 'arriv']);
  });
});
