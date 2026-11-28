import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { build } from 'esbuild';
import type { ApiError, Meta } from '../shared/api.ts';
import { diff, isValidRef, listBranches } from './git.ts';

const projectDir = path.resolve(import.meta.dirname, '../..');
const publicDir = path.join(projectDir, 'public');
const clientEntry = path.join(projectDir, 'src/ui/main.ts');
const STATIC: Record<string, string> = { '/': 'index.html', '/style.css': 'style.css' };
const TYPES: Record<string, string> = { '.html': 'text/html', '.css': 'text/css' };
const MAX_CONTEXT = 100_000;

export interface AppConfig {
  root: string;
  base: string;
  head: string;
}

function send(res: ServerResponse, status: number, body: string | Meta | ApiError, type = 'application/json'): void {
  res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

/** The page script, bundled from src/ui on each request so edits show up on refresh. */
async function bundleClient(): Promise<string> {
  const result = await build({
    entryPoints: [clientEntry],
    bundle: true,
    format: 'esm',
    target: 'es2023',
    write: false,
    sourcemap: 'inline',
    logLevel: 'silent',
  });
  return result.outputFiles[0]!.text;
}

export function createHandler(config: AppConfig) {
  const { root } = config;

  async function meta(res: ServerResponse): Promise<void> {
    send(res, 200, {
      repo: path.basename(root),
      root,
      base: config.base,
      head: config.head,
      branches: await listBranches(root),
    });
  }

  async function diffRoute(url: URL, res: ServerResponse): Promise<void> {
    const q = url.searchParams;
    const base = q.get('base');
    const head = q.get('head');
    const [baseOk, headOk] = await Promise.all([isValidRef(base, root), isValidRef(head, root)]);
    if (!baseOk || !headOk) return send(res, 404, { error: `unknown branch or commit: ${baseOk ? head : base}` });
    const context = Math.min(Math.max(Number.parseInt(q.get('ctx') ?? '3', 10) || 3, 0), MAX_CONTEXT);
    const patch = await diff(root, {
      base: base!,
      head: head!,
      mode: q.get('mode') === 'tips' ? 'tips' : 'pr',
      context,
      ignoreWhitespace: q.get('ws') === '1',
    });
    send(res, 200, patch, 'text/plain');
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      if (url.pathname === '/api/meta') return await meta(res);
      if (url.pathname === '/api/diff') return await diffRoute(url, res);
      if (url.pathname === '/app.js') return send(res, 200, await bundleClient(), 'text/javascript');
      const file = STATIC[url.pathname];
      if (!file) return send(res, 404, 'not found', 'text/plain');
      send(res, 200, await readFile(path.join(publicDir, file), 'utf8'), TYPES[path.extname(file)]);
    } catch (e) {
      send(res, 500, { error: e instanceof Error ? e.message : String(e) });
    }
  };
}
