import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { coverage } from '../../vitest.shared';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': { target: 'http://localhost:3000', ws: true } } },
  test: {
    environment: 'jsdom',
    testTimeout: 20000,
    exclude: ['**/node_modules/**', '**/dist/**', 'perf/**', 'e2e/**'],
    setupFiles: ['src/test-setup.ts'],
    coverage: { ...coverage, exclude: [...coverage.exclude, 'src/test-setup.ts', 'src/test-utils.tsx'] },
  },
});
