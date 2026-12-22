// Bundles the Action (src/main.ts and everything it imports) into the
// one committed file GitHub runs, dist/index.js. A JavaScript Action
// cannot run TypeScript. `npm run build` runs this; CI fails when the
// committed bundle differs from a fresh one.
import { build } from 'esbuild';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');

await build({
  // the paths esbuild writes into the bundle are relative to this
  absWorkingDir: ROOT,
  entryPoints: ['src/main.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  legalComments: 'eof',
  logLevel: 'warning',
});
