import { describe, it, expect } from 'vitest';

import {
  matchConversation,
  upsertRecent,
  updateTitle,
  labelFor,
  newChatUrl,
  newChatShortcut,
} from '../../main/recents.js';

// URL matching drives the quick-bar recents. If a service changes its URL
// shape these tests (and the matcher table) must be updated together.

describe('matchConversation', () => {
  it('matches real conversation URLs per service', () => {
    expect(matchConversation('deepseek', 'https://chat.deepseek.com/a/chat/s/abc123')).toEqual({
      id: 'abc123',
      url: 'https://chat.deepseek.com/a/chat/s/abc123',
    });
    expect(matchConversation('gemini', 'https://gemini.google.com/app/0f9a')?.id).toBe('0f9a');
    expect(matchConversation('glm', 'https://chat.z.ai/c/xyz')?.id).toBe('xyz');
    expect(matchConversation('kimi', 'https://www.kimi.com/chat/k-1')?.id).toBe('k-1');
    expect(matchConversation('claude', 'https://claude.ai/chat/c-9')?.id).toBe('c-9');
    expect(matchConversation('chatgpt', 'https://chatgpt.com/c/g-2')?.id).toBe('g-2');
    expect(matchConversation('qwen', 'https://chat.qwen.ai/c/q-1')?.id).toBe('q-1');
    expect(matchConversation('mistral', 'https://chat.mistral.ai/chat/m-1')?.id).toBe('m-1');
    expect(matchConversation('minimax', 'https://agent.minimax.io/chat/x-1')?.id).toBe('x-1');
  });

  it('ignores the new-chat landing pages', () => {
    expect(matchConversation('deepseek', 'https://chat.deepseek.com/')).toBeNull();
    expect(matchConversation('gemini', 'https://gemini.google.com/app')).toBeNull();
    expect(matchConversation('glm', 'https://chat.z.ai/')).toBeNull();
    expect(matchConversation('kimi', 'https://www.kimi.com/')).toBeNull();
    expect(matchConversation('claude', 'https://claude.ai/new')).toBeNull();
    expect(matchConversation('chatgpt', 'https://chatgpt.com/')).toBeNull();
    expect(matchConversation('qwen', 'https://chat.qwen.ai/')).toBeNull();
    expect(matchConversation('qwen', 'https://chat.qwen.ai/c/new-chat')).toBeNull();
    expect(matchConversation('mistral', 'https://chat.mistral.ai/')).toBeNull();
    expect(matchConversation('minimax', 'https://agent.minimax.io/')).toBeNull();
  });

  it('rejects a URL belonging to a different service', () => {
    expect(matchConversation('claude', 'https://chat.deepseek.com/a/chat/s/x')).toBeNull();
  });

  it('rejects non-http(s) and malformed URLs', () => {
    expect(matchConversation('deepseek', 'file:///tmp/chat.html')).toBeNull();
    expect(matchConversation('deepseek', 'not a url')).toBeNull();
    expect(matchConversation('bogus', 'https://chat.deepseek.com/a/chat/s/x')).toBeNull();
    expect(matchConversation('deepseek', undefined)).toBeNull();
  });

  it('never throws on a malformed percent-escape in the conversation id', () => {
    // decodeURIComponent URIErrors on bad escapes; navigation on such a URL
    // must still record an entry rather than abort the listener.
    expect(() =>
      matchConversation('claude', 'https://claude.ai/chat/%E0%A4%A')
    ).not.toThrow();
    expect(matchConversation('claude', 'https://claude.ai/chat/%E0%A4%A')?.id).toBe(
      '%E0%A4%A'
    );
  });
});

describe('upsertRecent', () => {
  it('prepends and de-duplicates by URL', () => {
    const list = [{ url: 'a', id: 'a' }, { url: 'b', id: 'b' }];
    const next = upsertRecent(list, { url: 'a', id: 'a', title: 'again' });
    expect(next.map((e) => e.url)).toEqual(['a', 'b']);
    expect(next[0].title).toBe('again');
  });

  it('caps the list length', () => {
    let list = [];
    for (let i = 0; i < 12; i++) list = upsertRecent(list, { url: `u${i}` }, 10);
    expect(list).toHaveLength(10);
    expect(list[0].url).toBe('u11');
  });

  it('tolerates a non-array input', () => {
    expect(upsertRecent(null, { url: 'a' })).toEqual([{ url: 'a' }]);
  });
});

describe('updateTitle', () => {
  it('updates only the matching id and reports no-op as same reference', () => {
    const list = [{ id: 'a', title: '' }, { id: 'b', title: 'keep' }];
    const next = updateTitle(list, 'a', 'Hello');
    expect(next[0].title).toBe('Hello');
    expect(next[1].title).toBe('keep');
    expect(updateTitle(next, 'a', 'Hello')).toBe(next);
    expect(updateTitle(next, 'missing', 'x')).toBe(next);
  });
});

describe('labelFor', () => {
  it('prefers the page title', () => {
    expect(labelFor('deepseek', { title: 'Fix the bug', id: 'abc' })).toBe('Fix the bug');
  });

  it('falls back to the service name and short id', () => {
    expect(labelFor('deepseek', { title: '  ', id: 'abcdef123' })).toBe('DeepSeek · abcdef');
    expect(labelFor('claude', { id: 'abcdef' })).toBe('Claude · abcdef');
  });

  it('falls back to the service name alone without an id', () => {
    expect(labelFor('gemini', {})).toBe('Gemini');
  });
});

describe('new chat helpers', () => {
  it('exposes a base URL for every service', () => {
    expect(newChatUrl('deepseek')).toBe('https://chat.deepseek.com/');
    expect(newChatUrl('claude')).toBe('https://claude.ai/new');
    expect(newChatUrl('chatgpt')).toBe('https://chatgpt.com/');
    expect(newChatUrl('bogus')).toBeNull();
  });

  it('uses a keyboard shortcut for gemini only', () => {
    expect(newChatShortcut('gemini')).toEqual({
      keyCode: 'O',
      modifiers: ['control', 'shift'],
    });
    expect(newChatShortcut('deepseek')).toBeNull();
  });
});
