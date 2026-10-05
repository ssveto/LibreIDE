'use strict';

// Tab-list model for the browser-style tab strip. Tabs are stored newest-first
// (index 0 is the leftmost tab): adding a tab pushes the rest to the right.
// Deliberately free of Electron so ordering, the post-close active pick and the
// hibernate cap can be unit-tested with plain Node.

let seq = 0;

function newTabId() {
  seq += 1;
  return `tab-${Date.now().toString(36)}-${seq}`;
}

function makeTab(fields = {}) {
  return {
    id: fields.id || newTabId(),
    service: fields.service || null,      // null for a Home tab
    kind: fields.kind === 'home' ? 'home' : 'chat',
    url: fields.url || '',
    title: fields.title || '',
    createdAt: fields.createdAt || Date.now(),
  };
}

// Newest tab goes to the left; an existing tab with the same id is replaced.
function addTab(tabs, tab) {
  const arr = Array.isArray(tabs) ? tabs : [];
  return [tab, ...arr.filter((t) => t && t.id !== tab.id)];
}

function closeTab(tabs, id) {
  return (Array.isArray(tabs) ? tabs : []).filter((t) => t && t.id !== id);
}

function findTab(tabs, id) {
  return (Array.isArray(tabs) ? tabs : []).find((t) => t && t.id === id) || null;
}

function isHomeTab(tab) {
  return Boolean(tab) && tab.kind === 'home';
}

// Which tab becomes active once `closedId` is gone. Prefer the tab that slid
// into the closed tab's slot, else the one to its left, else the last tab.
function nextActiveAfterClose(tabs, closedId) {
  const arr = Array.isArray(tabs) ? tabs : [];
  const idx = arr.findIndex((t) => t && t.id === closedId);
  if (idx === -1) return arr.length ? arr[0].id : null;
  const remaining = arr.filter((t) => t && t.id !== closedId);
  if (!remaining.length) return null;
  return remaining[Math.min(idx, remaining.length - 1)].id;
}

// Chat tabs beyond `cap` that should have their renderer unloaded. Excludes the
// active tab and Home tabs. `tabs` is newest-first, so the oldest chat tabs are
// trimmed first.
function hibernateCandidates(tabs, activeId, cap) {
  const arr = Array.isArray(tabs) ? tabs : [];
  const chat = arr.filter((t) => t && t.kind !== 'home');
  const keep = new Set(chat.slice(0, Math.max(0, cap)).map((t) => t.id));
  return chat.filter((t) => !keep.has(t.id) && t.id !== activeId);
}

// Prepend `entry`, de-duplicated by URL, capped at `cap`.
function upsertHistory(list, entry, cap = 30) {
  const arr = Array.isArray(list) ? list : [];
  const rest = arr.filter((e) => !(e && e.url === entry.url));
  return [entry, ...rest].slice(0, cap);
}

// Merge a refreshed title into the global-history entry for the same URL.
function updateHistoryTitle(list, url, title) {
  if (!Array.isArray(list)) return [];
  let changed = false;
  const next = list.map((e) => {
    if (e && e.url === url && e.title !== title) {
      changed = true;
      return { ...e, title };
    }
    return e;
  });
  return changed ? next : list;
}

module.exports = {
  newTabId,
  makeTab,
  addTab,
  closeTab,
  findTab,
  isHomeTab,
  nextActiveAfterClose,
  hibernateCandidates,
  upsertHistory,
  updateHistoryTitle,
};
