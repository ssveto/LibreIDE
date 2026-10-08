import { describe, it, expect } from 'vitest';

import { getAdapter, ADAPTERS } from '../../main/attach/index.js';

describe('attach adapter registry', () => {
  it('resolves every adapter by id', () => {
    expect(getAdapter('deepseek').id).toBe('deepseek');
    expect(getAdapter('gemini').id).toBe('gemini');
    expect(getAdapter('glm').id).toBe('glm');
    expect(getAdapter('kimi').id).toBe('kimi');
    expect(getAdapter('chatgpt').id).toBe('chatgpt');
    expect(getAdapter('claude').id).toBe('claude');
    expect(getAdapter('qwen').id).toBe('qwen');
    expect(getAdapter('mistral').id).toBe('mistral');
    expect(getAdapter('minimax').id).toBe('minimax');
  });

  it('resolves by URL host', () => {
    expect(getAdapter('https://chat.deepseek.com/a/chat').id).toBe('deepseek');
    expect(getAdapter('https://gemini.google.com/app').id).toBe('gemini');
    expect(getAdapter('https://chat.z.ai/').id).toBe('glm');
    expect(getAdapter('https://www.kimi.com/').id).toBe('kimi');
    expect(getAdapter('https://chatgpt.com/').id).toBe('chatgpt');
    expect(getAdapter('https://chat.openai.com/').id).toBe('chatgpt');
    expect(getAdapter('https://claude.ai/chat/1').id).toBe('claude');
    expect(getAdapter('https://chat.qwen.ai/').id).toBe('qwen');
    expect(getAdapter('https://chat.mistral.ai/').id).toBe('mistral');
    expect(getAdapter('https://agent.minimax.io/').id).toBe('minimax');
    expect(getAdapter('https://chat.minimax.io/').id).toBe('minimax');
  });

  it('returns null for unknown services', () => {
    expect(getAdapter('nope')).toBeNull();
    expect(getAdapter('https://example.com')).toBeNull();
    expect(getAdapter(null)).toBeNull();
    expect(getAdapter(undefined)).toBeNull();
  });

  it('exposes exactly the nine live services', () => {
    expect(ADAPTERS.map((a) => a.id).sort()).toEqual([
      'chatgpt', 'claude', 'deepseek', 'gemini', 'glm', 'kimi',
      'minimax', 'mistral', 'qwen',
    ]);
  });

  it('keeps the documented DeepSeek direct-CDP contract (no drop selectors)', () => {
    const ds = getAdapter('deepseek');
    expect(ds.requiresFileChooser).toBe(false);
    expect(ds.dropSelectors).toBeUndefined();
    expect(ds.verifyDrop).toBeUndefined();
  });

  it('marks the unproven drop targets verifyDrop:true', () => {
    for (const id of ['chatgpt', 'claude']) {
      const a = getAdapter(id);
      expect(a.verifyDrop).toBe(true);
      expect(Array.isArray(a.dropSelectors)).toBe(true);
      expect(typeof a.successSelector).toBe('string');
    }
  });
});
