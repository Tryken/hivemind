import { defineConfig } from 'vitest/config';
import { coverage } from '../../vitest.shared';

export default defineConfig({
  test: { coverage: { ...coverage, exclude: [...coverage.exclude, 'src/preload.ts', 'src/electron/**'] } },
});
