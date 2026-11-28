// Build the installable version: plain JS in dist/, so `npm i -g` works on any Node 20+ without
// running TypeScript from node_modules (which Node refuses to do).
//   dist/cli.js  the command and server
//   dist/app.js  the page script, served as-is instead of being bundled per request

import { rm } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');

await rm(dist, { recursive: true, force: true });
await Promise.all([
  build({
    entryPoints: [path.join(root, 'src/server/cli.ts')],
    outfile: path.join(dist, 'cli.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    packages: 'external', // only esbuild, which the installed server never loads
  }),
  build({
    entryPoints: [path.join(root, 'src/ui/main.ts')],
    outfile: path.join(dist, 'app.js'),
    bundle: true,
    format: 'esm',
    target: 'es2023',
    minify: true,
    sourcemap: false,
  }),
]);
console.log('built dist/cli.js and dist/app.js');
