import { describe, it, expect } from 'vitest';

import {
  redactSecrets,
  summarizeOutput,
  formatForChat,
  DEFAULT_OUTPUT_LINES,
} from '../../main/redact.js';

// These helpers produce text the app may hand back to a third-party chat. The
// tests pin the shapes that must be removed, the ordering guarantee (structured
// prefixes before generic assignments), and the truncation bounds.

describe('redactSecrets', () => {
  it('removes a PEM private key block, newlines included', () => {
    const pem = [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEowIBAAKCAQEA1234567890abcdef',
      'morebase64data==',
      '-----END RSA PRIVATE KEY-----',
    ].join('\n');
    const out = redactSecrets(`before\n${pem}\nafter`);
    expect(out).not.toContain('MIIEowIBAAKCAQEA');
    expect(out).toContain('[REDACTED:private-key]');
    expect(out).toContain('before');
    expect(out).toContain('after');
  });

  it('redacts GitHub, OpenAI, Anthropic, AWS, Slack and Google tokens', () => {
    const samples = [
      ['ghp_', 'ghp_' + 'a'.repeat(36)],
      ['github_pat_', 'github_pat_' + 'B'.repeat(24)],
      ['sk-', 'sk-' + 'c'.repeat(24)],
      ['sk-ant-', 'sk-ant-' + 'd'.repeat(24)],
      ['AKIA', 'AKIA' + 'A'.repeat(16)],
      ['xoxb-', 'xoxb-' + '1'.repeat(14)],
      ['AIza', 'AIza' + 'x'.repeat(35)],
    ];
    for (const [label, token] of samples) {
      const out = redactSecrets(`value=${token} end`);
      expect(out, label).not.toContain(token);
      expect(out, label).toContain('[REDACTED:');
    }
  });

  it('redacts a JWT and a Bearer header', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    const out = redactSecrets(`authorization: Bearer ${jwt}`);
    expect(out).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    // Bearer runs before JWT, so the header is caught as one bearer token.
    expect(out).toMatch(/\[REDACTED:(bearer|jwt)\]/);
  });

  it('keeps the key name for a generic assignment', () => {
    const out = redactSecrets('DATABASE_PASSWORD=hunter2xyz');
    expect(out).toBe('DATABASE_PASSWORD=[REDACTED:secret]');
  });

  it('handles quoted generic values', () => {
    const out = redactSecrets('api_key = "abcdef123456"');
    expect(out).toBe('api_key = [REDACTED:secret]');
  });

  it('does not touch short or ordinary values', () => {
    const input = 'token = ok\nuser = alice\ncount = 42';
    expect(redactSecrets(input)).toBe(input);
  });

  it('is idempotent', () => {
    const once = redactSecrets('password=supersecret1 and sk-' + 'a'.repeat(20));
    expect(redactSecrets(once)).toBe(once);
  });

  it('redacts structured prefixes even when a generic key is adjacent', () => {
    // The structured rule must win; the value must not be left as a fragment.
    const out = redactSecrets('OPENAI_API_KEY=sk-' + 'z'.repeat(24));
    expect(out).not.toContain('sk-zzzzzz');
    expect(out.startsWith('OPENAI_API_KEY=')).toBe(true);
  });
});

describe('summarizeOutput', () => {
  it('returns short output unchanged', () => {
    const res = summarizeOutput('a\nb\nc');
    expect(res.truncated).toBe(false);
    expect(res.text).toBe('a\nb\nc');
    expect(res.omittedLines).toBe(0);
  });

  it('keeps head, tail and an error sample, and reports the omission', () => {
    const lines = [];
    for (let i = 0; i < 400; i++) lines.push(`line ${i}`);
    lines[200] = 'ERROR: boom happened';
    const res = summarizeOutput(lines.join('\n'), { maxLines: 40 });
    expect(res.truncated).toBe(true);
    expect(res.omittedLines).toBeGreaterThan(0);
    expect(res.text).toContain('line 0');
    expect(res.text).toContain('line 399');
    expect(res.text).toContain('ERROR: boom happened');
    expect(res.text).toContain('omitted');
  });

  it('caps multi-byte output by byte budget', () => {
    const big = ('é'.repeat(1000) + '\n').repeat(20);
    const res = summarizeOutput(big, { maxLines: DEFAULT_OUTPUT_LINES, maxBytes: 2000 });
    expect(res.truncated).toBe(true);
    expect(Buffer.byteLength(res.text, 'utf8')).toBeLessThanOrEqual(2000);
  });

  it('does not loop on a huge single line', () => {
    const res = summarizeOutput('x'.repeat(100 * 1024), { maxBytes: 1024 });
    expect(res.truncated).toBe(true);
    expect(res.text.length).toBe(1024);
  });
});

describe('formatForChat', () => {
  it('redacts before summarizing', () => {
    const lines = ['sk-' + 'a'.repeat(24)];
    for (let i = 0; i < 300; i++) lines.push(`filler ${i}`);
    const res = formatForChat(lines.join('\n'), { maxLines: 20 });
    expect(res.text).not.toContain('sk-aaaa');
    expect(res.text).toContain('[REDACTED:api-key]');
  });

  it('can skip redaction but still summarize', () => {
    const res = formatForChat('secret=abcdef123', { redact: false });
    expect(res.text).toBe('secret=abcdef123');
  });
});
