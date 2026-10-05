import { describe, it, expect } from 'vitest';

import { SERVICE_ORDER, routePrompt } from '../../main/router.js';

describe('routePrompt', () => {
  it('routes coding prompts to a coding service', () => {
    expect(routePrompt('refactor this function please').service).toBe('deepseek');
    expect(routePrompt('refactor this function please').rule).toBe('code');
    expect(routePrompt('there is a bug in my regex').service).toBe('deepseek');
  });

  it('routes long-document prompts to Gemini first', () => {
    expect(routePrompt('summarize this PDF').service).toBe('gemini');
    expect(routePrompt('summarize this PDF').rule).toBe('long-context');
  });

  it('routes writing prompts to ChatGPT first', () => {
    expect(routePrompt('write a blog post about cats').service).toBe('chatgpt');
    expect(routePrompt('write a blog post about cats').rule).toBe('writing');
  });

  it('honours the available list within a rule', () => {
    // Gemini is unavailable, so the long-document rule falls to Claude.
    expect(routePrompt('summarize this paper', { available: ['claude', 'deepseek'] }).service)
      .toBe('claude');
  });

  it('falls back to the last used service when no rule matches', () => {
    const res = routePrompt('hello there', { fallback: 'claude' });
    expect(res.service).toBe('claude');
    expect(res.rule).toBe('fallback');
  });

  it('uses the first available service when there is no fallback', () => {
    const res = routePrompt('hello there', { available: ['kimi', 'glm'] });
    expect(res.service).toBe('kimi');
    expect(res.rule).toBe('default');
  });

  it('defaults to DeepSeek when nothing is available', () => {
    const res = routePrompt('hello', { available: [] });
    expect(res.service).toBe('deepseek');
  });

  it('never returns a service outside the known order', () => {
    for (const p of ['code', 'summarize a pdf', 'write a poem', 'just chatting']) {
      expect(SERVICE_ORDER).toContain(routePrompt(p).service);
    }
  });
});
