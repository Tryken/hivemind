import type { ViteUserConfig } from 'vitest/config';

/** Coverage gate from CLAUDE.md: 80% overall. Critical paths add their own 100% thresholds. */
export const coverage: NonNullable<ViteUserConfig['test']>['coverage'] = {
  provider: 'v8',
  reporter: ['text-summary', 'lcov'],
  include: ['src/**/*.{ts,tsx}'],
  exclude: ['src/**/*.test.{ts,tsx}', 'src/main.{ts,tsx}', 'src/**/index.ts', 'src/**/*.d.ts'],
  thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
};
