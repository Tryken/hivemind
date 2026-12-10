// Bundles main and preload for Electron (CommonJS). electron and electron-updater stay external.
import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: true,
  // ws optionally requires native add-ons; without them it falls back to JS
  external: ['electron', 'electron-updater', 'bufferutil', 'utf-8-validate', '@anthropic-ai/claude-agent-sdk'],
};
await build({ ...common, entryPoints: ['src/electron/main.ts'], outfile: 'dist/main.js' });
await build({ ...common, entryPoints: ['src/preload.ts'], outfile: 'dist/preload.js' });
console.log('local-agent built');
