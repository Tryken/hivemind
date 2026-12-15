import { defineConfig } from 'vitest/config';
import swc from 'unplugin-swc';
import { coverage } from '../../vitest.shared';

// SWC keeps decorator metadata, which Nest's dependency injection needs (esbuild drops it).
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    testTimeout: 20_000,
    // PGlite start + migrations run in DB hooks; the 10 s default is too tight on Windows
    hookTimeout: 60_000,
    coverage: {
      ...coverage,
      exclude: [...coverage.exclude, 'src/db/postgres.ts', 'src/test-utils.ts', 'src/db/test-db.ts'],
      // CLAUDE.md: critical paths need 100%
      thresholds: {
        ...coverage.thresholds,
        'src/auth/**': { lines: 100, functions: 100, branches: 100, statements: 100 },
        'src/machines/**': { lines: 100, functions: 100, branches: 100, statements: 100 },
        // M9-A: OAuth for the MCP connector and the MCP endpoint itself
        'src/oauth/**': { lines: 100, functions: 100, branches: 100, statements: 100 },
        'src/mcp/**': { lines: 100, functions: 100, branches: 100, statements: 100 },
        'src/runs/queue.service.ts': { lines: 100, functions: 100, branches: 100, statements: 100 },
        // HIVE-123: GitHub token handling and project assignment
        'src/github/**': { lines: 100, functions: 100, branches: 100, statements: 100 },
        // F-16: Claude token storage/decryption and the server runner
        'src/runner/token.service.ts': { lines: 100, functions: 100, branches: 100, statements: 100 },
        'src/runs/server-runner.service.ts': { lines: 100, functions: 100, branches: 100, statements: 100 },
      },
    },
  },
});
