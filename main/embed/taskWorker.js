'use strict';

const path = require('path');
const { Worker } = require('worker_threads');

// Unified background-task abstraction.
//
// Production uses Electron's `utilityProcess` for crash isolation; tests and
// non-Electron contexts fall back to `worker_threads`. Both expose the same
// minimal message-passing surface (`postMessage` + `on('message')`), so callers
// never branch on the transport.

const DEFAULT_WORKER_MODULE = path.join(__dirname, 'worker.js');

function canUseUtilityProcess() {
  try {
    const electron = require('electron');
    return Boolean(
      electron &&
      electron.utilityProcess &&
      typeof electron.utilityProcess.fork === 'function'
    );
  } catch {
    return false;
  }
}

class TaskWorkerBase {
  constructor(kind) {
    this.kind = kind;
    this._listeners = new Map();
  }

  on(event, cb) {
    if (typeof cb !== 'function') return this;
    if (!this._listeners.has(event)) this._listeners.set(event, []);
    this._listeners.get(event).push(cb);
    return this;
  }

  off(event, cb) {
    const list = this._listeners.get(event);
    if (list) {
      const i = list.indexOf(cb);
      if (i >= 0) list.splice(i, 1);
    }
    return this;
  }

  _emit(event, payload) {
    for (const cb of this._listeners.get(event) || []) {
      try { cb(payload); } catch { /* listener errors must not kill the host */ }
    }
  }
}

class ThreadTaskWorker extends TaskWorkerBase {
  constructor({ modulePath = DEFAULT_WORKER_MODULE, workerData } = {}) {
    super('thread');
    this._worker = new Worker(modulePath, workerData === undefined ? {} : { workerData });
    this._worker.on('message', (msg) => this._emit('message', msg));
    this._worker.on('error', (err) => this._emit('error', err));
    this._worker.on('exit', (code) => this._emit('exit', code));
  }

  postMessage(message) {
    this._worker.postMessage(message);
    return this;
  }

  terminate() {
    return this._worker.terminate();
  }
}

class UtilityTaskWorker extends TaskWorkerBase {
  constructor({ modulePath = DEFAULT_WORKER_MODULE, serviceName = 'libreide-embed' } = {}) {
    super('utility');
    let utilityProcess = null;
    try { utilityProcess = require('electron').utilityProcess; } catch { utilityProcess = null; }
    if (!utilityProcess || typeof utilityProcess.fork !== 'function') {
      throw new Error('utilityProcess is unavailable (not running inside Electron)');
    }
    this._child = utilityProcess.fork(modulePath, [], { serviceName });
    this._child.on('message', (msg) => this._emit('message', msg));
    this._child.on('exit', (code) => this._emit('exit', code));
  }

  postMessage(message) {
    this._child.postMessage(message);
    return this;
  }

  terminate() {
    try { this._child.kill(); } catch { /* already gone */ }
    return Promise.resolve();
  }
}

/**
 * @param {'auto'|'thread'|'utility'} kind
 * @param {{ modulePath?: string, workerData?: object, serviceName?: string }} [opts]
 */
function createTaskWorker(kind = 'auto', opts = {}) {
  if (kind === 'thread') return new ThreadTaskWorker(opts);
  if (kind === 'utility') return new UtilityTaskWorker(opts);
  if (canUseUtilityProcess()) return new UtilityTaskWorker(opts);
  return new ThreadTaskWorker(opts);
}

module.exports = {
  createTaskWorker,
  canUseUtilityProcess,
  TaskWorkerBase,
  ThreadTaskWorker,
  UtilityTaskWorker,
  DEFAULT_WORKER_MODULE,
};
