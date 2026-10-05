import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Real temp workspace used across IPC tests.
export function makeWorkspace(prefix = 'libreide-ws-') {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return ws;
}

export function write(ws, rel, content = 'x') {
  const abs = path.join(ws, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

export function read(ws, rel) {
  return fs.readFileSync(path.join(ws, rel), 'utf8');
}

export function rm(ws) {
  try { fs.rmSync(ws, { recursive: true, force: true }); } catch {}
}
