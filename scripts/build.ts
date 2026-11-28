// Build the installable version: plain JS in dist/, committed to the repo so that
// `npm i -g github:raulmendev/margin` needs no build step and no dependencies.
// (npm runs a git dependency's `prepare` without its devDependencies on a global install.)
//   dist/cli.js  the command and server
//   dist/app.js  the page script, served as-is instead of being bundled per request
//
// `node scripts/build.ts --check` builds in memory and fails if dist/ differs: run by `npm run check`.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build, type BuildOptions } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const check = process.argv.includes('--check');

const targets: BuildOptions[] = [
  {
    entryPoints: [path.join(root, 'src/server/cli.ts')],
    outfile: path.join(dist, 'cli.js'),
    platform: 'node',
    target: 'node20',
    packages: 'external', // only esbuild, which the installed server never loads
  },
  {
    entryPoints: [path.join(root, 'src/ui/main.ts')],
    outfile: path.join(dist, 'app.js'),
    target: 'es2023',
    minify: true,
  },
];

const outputs = (
  await Promise.all(targets.map((t) => build({ ...t, bundle: true, format: 'esm', write: false, logLevel: 'warning' })))
).flatMap((r) => r.outputFiles);

if (check) {
  const stale: string[] = [];
  for (const out of outputs) {
    const current = await readFile(out.path, 'utf8').catch(() => null);
    if (current !== out.text) stale.push(path.relative(root, out.path));
  }
  if (stale.length) {
    console.error(`dist/ is out of date (${stale.join(', ')}): run \`npm run build\` and commit the result.`);
    process.exit(1);
  }
  console.log('dist/ is up to date');
} else {
  await mkdir(dist, { recursive: true });
  await Promise.all(
    outputs.map((out) => writeFile(out.path, out.text, { mode: out.path.endsWith('cli.js') ? 0o755 : 0o644 })),
  );
  console.log('built dist/cli.js and dist/app.js');
}
