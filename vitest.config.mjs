import { defineConfig } from 'vitest/config';

// Unit + IPC-integration tests run in plain Node. `main.js` is pulled in by the
// IPC harness with a mocked `electron` module, so no Electron binary is needed.
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'tests/unit/**/*.test.js',
      'tests/ipc/**/*.test.js',
    ],
    pool: 'forks',
    // The file indexer starts real chokidar watchers; keep fork count modest.
    poolOptions: {
      forks: { maxForks: 4, minForks: 1 },
    },
    testTimeout: 20000,
    hookTimeout: 20000,
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage',
      reporter: ['text', 'html', 'lcov'],
      include: ['main.js', 'main/**/*.js'],
      exclude: ['main/attach/probe.js'],
    },
  },
});
