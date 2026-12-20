import { configDefaults, defineConfig } from 'vitest/config';
import { coverage } from '../../vitest.shared';

export default defineConfig({
  test: {
    // HIVE-257: e2e/ gehört Playwright
    exclude: [...configDefaults.exclude, 'e2e/**'],
    // echte git-Operationen (init/worktree) sind unter Last auf Windows langsam
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      ...coverage,
      exclude: [...coverage.exclude, 'src/preload.ts', 'src/electron/**'],
      // CLAUDE.md: tunnel and machine tokens are critical
      thresholds: {
        ...coverage.thresholds,
        'src/tunnel.ts': { lines: 100, functions: 100, branches: 100, statements: 100 },
        'src/token.ts': { lines: 100, functions: 100, branches: 100, statements: 100 },
      },
    },
  },
});
