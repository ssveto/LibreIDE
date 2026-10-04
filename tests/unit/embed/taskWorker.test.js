import { describe, it, expect } from 'vitest';

import {
  createTaskWorker,
  canUseUtilityProcess,
  ThreadTaskWorker,
} from '../../../main/embed/taskWorker.js';

function nextMessage(worker) {
  return new Promise((resolve, reject) => {
    const onMsg = (m) => {
      worker.off('message', onMsg);
      worker.off('error', onErr);
      resolve(m);
    };
    const onErr = (e) => {
      worker.off('message', onMsg);
      worker.off('error', onErr);
      reject(e);
    };
    worker.on('message', onMsg);
    worker.on('error', onErr);
  });
}

describe('createTaskWorker', () => {
  it('falls back to a thread worker outside Electron', async () => {
    expect(canUseUtilityProcess()).toBe(false);
    const w = createTaskWorker('auto');
    expect(w).toBeInstanceOf(ThreadTaskWorker);
    expect(w.kind).toBe('thread');
    await w.terminate();
  });

  it('throws a clear error when utilityProcess is requested without Electron', () => {
    expect(() => createTaskWorker('utility')).toThrow(/utilityProcess/);
  });

  it('round-trips an init request through the real worker', async () => {
    const w = createTaskWorker('thread');
    try {
      const p = nextMessage(w);
      w.postMessage({ id: 1, type: 'init', embedderKind: 'stub', dim: 8, storePath: null });
      expect(await p).toMatchObject({ id: 1, ok: true, modelId: 'stub-8', dim: 8, size: 0 });
    } finally {
      await w.terminate();
    }
  });

  it('reports unknown message types as errors', async () => {
    const w = createTaskWorker('thread');
    try {
      const p = nextMessage(w);
      w.postMessage({ id: 7, type: 'bogus' });
      const msg = await p;
      expect(msg.ok).toBe(false);
      expect(msg.error).toMatch(/unknown message/);
    } finally {
      await w.terminate();
    }
  });
});
