import { describe, it, expect } from 'vitest';

import { getActiveService } from '../../main/serviceUrl.js';

// Service identity drives credential routing and partition selection, so host
// matching must be anchored: look-alike or suffix-colliding hosts must never
// be recognized as a service.

describe('getActiveService', () => {
  it('maps each service hosts (incl. subdomains and www)', () => {
    expect(getActiveService('https://gemini.google.com/app')).toBe('gemini');
    expect(getActiveService('https://chat.deepseek.com/a/chat/s/x')).toBe('deepseek');
    expect(getActiveService('https://deepseek.com')).toBe('deepseek');
    expect(getActiveService('https://chat.z.ai/c/x')).toBe('glm');
    expect(getActiveService('https://z.ai')).toBe('glm');
    expect(getActiveService('https://www.kimi.com/chat/x')).toBe('kimi');
    expect(getActiveService('https://www.moonshot.cn/chat/x')).toBe('kimi');
    expect(getActiveService('https://chatgpt.com/c/x')).toBe('chatgpt');
    expect(getActiveService('https://chat.openai.com/c/x')).toBe('chatgpt');
    expect(getActiveService('https://claude.ai/chat/x')).toBe('claude');
    expect(getActiveService('https://www.claude.ai/chat/x')).toBe('claude');
    expect(getActiveService('https://chat.qwen.ai/')).toBe('qwen');
    expect(getActiveService('https://chat.mistral.ai/')).toBe('mistral');
    expect(getActiveService('https://agent.minimax.io/')).toBe('minimax');
    expect(getActiveService('https://chat.minimax.io/')).toBe('minimax');
  });

  it('rejects look-alike hosts embedding a service name', () => {
    expect(getActiveService('https://notgemini.google.com.evil.io/')).toBe('unknown');
    expect(getActiveService('https://notdeepseek.com/')).toBe('unknown');
    expect(getActiveService('https://deepseek-ssocatch.evil.io/chat/x')).toBe('unknown');
  });

  it('rejects hosts that merely end in a service domain', () => {
    expect(getActiveService('https://enjoyz.ai/')).toBe('unknown');
    expect(getActiveService('https://evil.claude.ai.example.com/')).toBe('unknown');
    expect(getActiveService('https://kimi.com.evil.io/')).toBe('unknown');
  });

  it('treats an unhyphenated look-alike inside the domain as unknown', () => {
    expect(getActiveService('https://deepseek.com.evil.io/')).toBe('unknown');
  });

  it('treats non-chat pages, unparseable URLs and empty hostnames as unknown', () => {
    expect(getActiveService('https://google.com/')).toBe('unknown');
    expect(getActiveService('file:///tmp/fixture.html')).toBe('unknown');
    expect(getActiveService('not a url')).toBe('unknown');
    expect(getActiveService('')).toBe('unknown');
  });
});
