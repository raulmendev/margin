import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { ApiError, Commits, Meta, ReportResult, Review, Uncommitted } from '../shared/api.ts';
import { analyticsOn, appendStats, parseStats, setAnalytics } from './analytics.ts';
import {
  diff,
  fileAt,
  fileOnDisk,
  isCheckedOut,
  isValidRef,
  listBranches,
  listCommits,
  uncommittedPaths,
} from './git.ts';
import { MAX_REVIEW_BYTES, parseReview, readReview, writeReview } from './reviews.ts';
import { buildReport } from './report.ts';
import { appendBatch, parseBatch, readSessions, saveReport } from './usage-store.ts';

// Installed, this file is bundled into dist/cli.js next to a prebuilt dist/app.js.
// In development it runs from src/server, and the page script is bundled on each request.
const bundled = path.basename(import.meta.dirname) === 'dist';
const projectDir = path.resolve(import.meta.dirname, bundled ? '..' : '../..');
const publicDir = path.join(projectDir, 'public');
const STATIC: Record<string, string> = { '/': 'index.html', '/style.css': 'style.css' };
const TYPES: Record<string, string> = { '.html': 'text/html', '.css': 'text/css' };
const MAX_CONTEXT = 100_000;

export interface AppConfig {
  root: string;
  reviewsDir: string;
  base: string;
  head: string;
  record: boolean;
}

type Body = string | Meta | Review | ReportResult | Uncommitted | Commits | ApiError | null;

function send(res: ServerResponse, status: number, body: Body, type = 'application/json'): void {
  res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
  if (status === 204) res.end();
  else res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

async function clientScript(): Promise<string> {
  if (bundled) return readFile(path.join(projectDir, 'dist/app.js'), 'utf8');
  const { build } = await import('esbuild'); // a dev dependency, loaded only in development
  const result = await build({
    entryPoints: [path.join(projectDir, 'src/ui/main.ts')],
    bundle: true,
    format: 'esm',
    target: 'es2023',
    write: false,
    sourcemap: 'inline',
    logLevel: 'silent',
  });
  return result.outputFiles[0]!.text;
}

async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_REVIEW_BYTES) throw new Error('review too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createHandler(config: AppConfig) {
  const { root, reviewsDir } = config;

  async function meta(res: ServerResponse): Promise<void> {
    send(res, 200, {
      app: 'margin',
      repo: path.basename(root),
      root,
      base: config.base,
      head: config.head,
      ...(await listBranches(root)),
      record: config.record,
      analytics: await analyticsOn(),
    });
  }

  async function diffRoute(url: URL, res: ServerResponse): Promise<void> {
    const q = url.searchParams;
    const base = q.get('base');
    const head = q.get('head');
    const [baseOk, headOk] = await Promise.all([isValidRef(base, root), isValidRef(head, root)]);
    if (!baseOk || !headOk) return send(res, 404, { error: `unknown branch or commit: ${baseOk ? head : base}` });
    const context = Math.min(Math.max(Number.parseInt(q.get('ctx') ?? '3', 10) || 3, 0), MAX_CONTEXT);
    // Picked commits: only what they changed, whatever the branches.
    const from = q.get('from');
    const to = q.get('to');
    if (from !== null || to !== null) {
      const [fromOk, toOk] = await Promise.all([isValidRef(from, root), isValidRef(to, root)]);
      if (!fromOk || !toOk) return send(res, 404, { error: `unknown commit: ${fromOk ? to : from}` });
      const ignoreWhitespace = q.get('ws') === '1';
      const patch = await diff(root, {
        base: base!,
        head: head!,
        mode: 'pr',
        context,
        ignoreWhitespace,
        commits: { from: from!, to: to! },
      });
      return send(res, 200, patch, 'text/plain');
    }
    const patch = await diff(root, {
      base: base!,
      head: head!,
      mode: q.get('mode') === 'tips' ? 'tips' : 'pr',
      context,
      ignoreWhitespace: q.get('ws') === '1',
      worktree: q.get('wt') === '1' && (await isCheckedOut(root, head!)),
    });
    send(res, 200, patch, 'text/plain');
  }

  async function reviewRoute(req: IncomingMessage, url: URL, res: ServerResponse): Promise<void> {
    const pair = url.searchParams.get('pair');
    if (!pair) return send(res, 400, { error: 'missing pair' });
    if (req.method === 'GET') return send(res, 200, await readReview(reviewsDir, pair));
    if (req.method !== 'PUT') return send(res, 405, { error: 'method not allowed' });
    let review: Review;
    try {
      review = parseReview(await readBody(req));
    } catch (e) {
      return send(res, 400, { error: e instanceof Error ? e.message : String(e) });
    }
    await writeReview(reviewsDir, pair, review);
    send(res, 204, null);
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    // Only answer requests addressed to this machine by name or IP. Blocks DNS-rebinding pages
    // from reading diffs or writing notes through the user's browser.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? ''))
      return send(res, 403, 'forbidden', 'text/plain');
    // Other sites can send simple POSTs here without asking first; browsers mark them with their Origin.
    const origin = req.headers.origin;
    if (req.method !== 'GET' && origin !== undefined && origin !== `http://${req.headers.host}`)
      return send(res, 403, 'forbidden', 'text/plain');
    try {
      if (url.pathname === '/api/meta') return await meta(res);
      if (url.pathname === '/api/diff') return await diffRoute(url, res);
      if (url.pathname === '/api/review') return await reviewRoute(req, url, res);
      if (url.pathname === '/api/commits') {
        const base = url.searchParams.get('base');
        const head = url.searchParams.get('head');
        if (!(await isValidRef(base, root)) || !(await isValidRef(head, root)))
          return send(res, 200, { commits: [], truncated: false });
        return send(res, 200, await listCommits(root, base!, head!));
      }
      if (url.pathname === '/api/uncommitted') {
        const head = url.searchParams.get('head') ?? '';
        if (!(await isCheckedOut(root, head))) return send(res, 200, { paths: null, skipped: [] });
        return send(res, 200, await uncommittedPaths(root));
      }
      if (url.pathname === '/api/file') {
        const ref = url.searchParams.get('ref');
        const file = url.searchParams.get('path') ?? '';
        if (!(await isValidRef(ref, root))) return send(res, 404, { error: `unknown branch or commit: ${ref}` });
        // With uncommitted changes on screen, the new side of the diff is the file on disk.
        if (url.searchParams.get('wt') === '1' && (await isCheckedOut(root, ref!)))
          return send(res, 200, await fileOnDisk(root, file), 'text/plain');
        return send(res, 200, await fileAt(root, ref!, file), 'text/plain');
      }
      if (url.pathname === '/api/usage' && req.method === 'POST' && config.record) {
        await appendBatch(parseBatch(await readBody(req)));
        return send(res, 204, null);
      }
      if (url.pathname === '/api/stats' && req.method === 'POST') {
        if (await analyticsOn()) await appendStats(parseStats(await readBody(req)));
        return send(res, 204, null);
      }
      if (url.pathname === '/api/analytics' && req.method === 'POST') {
        const { on } = JSON.parse(await readBody(req)) as { on?: unknown };
        if (typeof on !== 'boolean') return send(res, 400, { error: 'expected {"on": true|false}' });
        await setAnalytics(on);
        return send(res, 204, null);
      }
      if (url.pathname === '/api/report' && req.method === 'POST' && config.record) {
        const sessions = await readSessions();
        return send(res, 200, { file: await saveReport(buildReport(sessions)), sessions: sessions.length });
      }
      if (url.pathname === '/app.js') return send(res, 200, await clientScript(), 'text/javascript');
      const file = STATIC[url.pathname];
      if (!file) return send(res, 404, 'not found', 'text/plain');
      send(res, 200, await readFile(path.join(publicDir, file), 'utf8'), TYPES[path.extname(file)]);
    } catch (e) {
      send(res, 500, { error: e instanceof Error ? e.message : String(e) });
    }
  };
}
