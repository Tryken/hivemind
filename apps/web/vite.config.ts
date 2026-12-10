import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { coverage } from '../../vitest.shared';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test-setup.ts'],
    coverage: { ...coverage, exclude: [...(coverage?.exclude ?? []), 'src/test-setup.ts'] },
  },
});
