import { describe, it, expect } from 'vitest';

import {
  createStubEmbedder,
  embedOne,
  fnv1a,
  tokenize,
  DEFAULT_DIM,
} from '../../../main/embed/stubEmbedder.js';

function norm(v) {
  let s = 0;
  for (const x of v) s += x * x;
  return Math.sqrt(s);
}

describe('stubEmbedder', () => {
  it('is deterministic for identical input', async () => {
    const e = createStubEmbedder();
    const [a] = await e.embed(['hello world']);
    const [b] = await e.embed(['hello world']);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('produces different vectors for different input', async () => {
    const e = createStubEmbedder();
    const [a] = await e.embed(['hello world']);
    const [b] = await e.embed(['goodbye world']);
    expect(Array.from(a)).not.toEqual(Array.from(b));
  });

  it('has the configured dimension and unit length', async () => {
    const e = createStubEmbedder({ dim: 64 });
    expect(e.dim).toBe(64);
    expect(e.id).toBe('stub-64');
    const [v] = await e.embed(['some tokens here']);
    expect(v.length).toBe(64);
    expect(norm(v)).toBeCloseTo(1, 6);
  });

  it('returns a zero vector for empty text', async () => {
    const e = createStubEmbedder({ dim: 16 });
    const [v] = await e.embed(['']);
    expect(norm(v)).toBe(0);
    expect(embedOne('', 16).every((x) => x === 0)).toBe(true);
  });

  it('embeds a batch', async () => {
    const e = createStubEmbedder({ dim: 8 });
    const out = await e.embed(['a', 'b', 'c']);
    expect(out).toHaveLength(3);
    expect(out.every((v) => v.length === 8)).toBe(true);
  });

  it('defaults the dimension and accepts a bare string', async () => {
    expect(createStubEmbedder().dim).toBe(DEFAULT_DIM);
    const [v] = await createStubEmbedder({ dim: 4 }).embed('solo');
    expect(v.length).toBe(4);
  });

  it('tokenizes and hashes deterministically', () => {
    expect(tokenize('Foo, bar_baz qux')).toEqual(['foo', 'bar_baz', 'qux']);
    expect(tokenize(null)).toEqual([]);
    expect(fnv1a('abc')).toBe(fnv1a('abc'));
    expect(fnv1a('abc')).not.toBe(fnv1a('abd'));
  });
});
