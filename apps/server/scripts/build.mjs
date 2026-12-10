// Bundles the server (incl. workspace packages) into dist/main.js.
// esbuild cannot emit decorator metadata, so .ts files go through SWC first (Nest DI needs it).
import { build } from 'esbuild';
import { transformFile } from '@swc/core';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const external = Object.keys(pkg.dependencies).filter((d) => !d.startsWith('@ab/'));

const swcDecorators = {
  name: 'swc-decorators',
  setup(b) {
    b.onLoad({ filter: /\.ts$/ }, async (args) => {
      const { code } = await transformFile(args.path, {
        jsc: {
          parser: { syntax: 'typescript', decorators: true },
          transform: { legacyDecorator: true, decoratorMetadata: true },
          target: 'es2022',
        },
        module: { type: 'es6' },
        sourceMaps: 'inline',
      });
      return { contents: code, loader: 'js' };
    });
  },
};

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: 'dist/main.js',
  sourcemap: true,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  external: [...external, '@nestjs/microservices', '@nestjs/websockets', 'class-transformer', 'class-validator'],
  plugins: [swcDecorators],
  logLevel: 'info',
});
