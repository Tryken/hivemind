import { defineConfig } from 'vitest/config';
import swc from 'unplugin-swc';
import { coverage } from '../../vitest.shared';

// SWC keeps decorator metadata, which Nest's dependency injection needs (esbuild drops it).
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: { coverage },
});
