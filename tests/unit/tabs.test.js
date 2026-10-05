import { describe, it, expect } from 'vitest';

import {
  makeTab,
  addTab,
  closeTab,
  findTab,
  isHomeTab,
  nextActiveAfterClose,
  hibernateCandidates,
  upsertHistory,
  updateHistoryTitle,
} from '../../main/tabs.js';

const chat = (id, service = 'deepseek') => ({ id, kind: 'chat', service });
const home = (id) => ({ id, kind: 'home', service: null });

describe('tab ordering', () => {
  it('prepends a new tab so it is leftmost, pushing others right', () => {
    const tabs = addTab([chat('a'), chat('b')], chat('c'));
    expect(tabs.map((t) => t.id)).toEqual(['c', 'a', 'b']);
  });

  it('replaces an existing tab with the same id instead of duplicating it', () => {
    const tabs = addTab([chat('a'), chat('b')], chat('a'));
    expect(tabs.map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('closes by id and finds tabs', () => {
    const tabs = closeTab([chat('a'), chat('b')], 'a');
    expect(tabs.map((t) => t.id)).toEqual(['b']);
    expect(findTab(tabs, 'b').service).toBe('deepseek');
    expect(findTab(tabs, 'missing')).toBeNull();
  });
});

describe('nextActiveAfterClose', () => {
  it('picks the tab that slid into the closed slot', () => {
    // [a, b, c]; closing b should focus c (index 1 after removal).
    expect(nextActiveAfterClose([chat('a'), chat('b'), chat('c')], 'b')).toBe('c');
  });

  it('falls back to the previous tab for the last one', () => {
    expect(nextActiveAfterClose([chat('a'), chat('b')], 'b')).toBe('a');
  });

  it('returns null when the last tab is closed', () => {
    expect(nextActiveAfterClose([chat('a')], 'a')).toBeNull();
  });
});

describe('hibernateCandidates', () => {
  it('returns the oldest chat tabs beyond the cap, excluding active and home', () => {
    const tabs = [
      chat('a'), chat('b'), chat('c'), chat('d'), home('h'),
    ];
    // cap 2 keeps a and b; c and d are candidates, home never counts.
    expect(hibernateCandidates(tabs, 'a', 2).map((t) => t.id)).toEqual(['c', 'd']);
    // The active tab is never hibernated even if it is old.
    expect(hibernateCandidates(tabs, 'd', 2).map((t) => t.id)).toEqual(['c']);
  });

  it('returns nothing when at or under the cap', () => {
    expect(hibernateCandidates([chat('a'), chat('b')], 'a', 2)).toEqual([]);
  });
});

describe('global history', () => {
  it('prepends, de-duplicates by URL and caps', () => {
    let list = [];
    list = upsertHistory(list, { url: 'u1', title: 'one' }, 2);
    list = upsertHistory(list, { url: 'u2', title: 'two' }, 2);
    list = upsertHistory(list, { url: 'u1', title: 'one!' }, 2);
    expect(list.map((e) => e.url)).toEqual(['u1', 'u2']);
    expect(list[0].title).toBe('one!');
    list = upsertHistory(list, { url: 'u3' }, 2);
    expect(list.map((e) => e.url)).toEqual(['u3', 'u1']);
  });

  it('merges a refreshed title by URL', () => {
    const list = [{ url: 'u1', title: 'old' }];
    expect(updateHistoryTitle(list, 'u1', 'new')[0].title).toBe('new');
    expect(updateHistoryTitle(list, 'u2', 'new')).toBe(list);
  });
});

describe('makeTab / isHomeTab', () => {
  it('defaults to a chat tab with a generated id', () => {
    const t = makeTab();
    expect(t.kind).toBe('chat');
    expect(t.service).toBeNull();
    expect(typeof t.id).toBe('string');
    expect(isHomeTab(t)).toBe(false);
  });

  it('marks home tabs', () => {
    expect(isHomeTab(makeTab({ kind: 'home' }))).toBe(true);
  });
});
