import { defineConfig } from 'vitest/config';
import { coverage } from '../../vitest.shared';

export default defineConfig({
  test: {
    coverage: {
      ...coverage,
      // CLAUDE.md: agent permissions are critical
      thresholds: {
        ...coverage.thresholds,
        'src/permissions.ts': { lines: 100, functions: 100, branches: 100, statements: 100 },
      },
    },
  },
});
