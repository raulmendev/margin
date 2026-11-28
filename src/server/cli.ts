#!/usr/bin/env node
// margin: compare two git branches in the browser.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { Meta } from '../shared/api.ts';
import { describeStats, firstRunNotice, setAnalytics, uploadStats } from './analytics.ts';
import { currentBranch, guessBase, isValidRef, repoRoot } from './git.ts';
import { prRefs } from './pr.ts';
import { buildReport } from './report.ts';
import { reviewsDir } from './reviews.ts';
import { createHandler } from './routes.ts';
import { readSessions, saveReport, sessionsDir } from './usage-store.ts';

const USAGE = `Usage:
  margin [base] [head]        compare two branches (default: your branch vs main/master)
  margin pr <number|url>      review a GitHub pull request (needs the gh CLI)
  margin report               write a usage report from sessions recorded with --record
  margin analytics [on|off]   show, or turn on/off, the anonymous feature-use counters

Options:
  -C, --repo <path>   use the repo at <path> instead of the current folder
  -p, --port <n>      first port to try (default ${process.env['MARGIN_PORT'] ?? 4747})
  -r, --record        record how you use the page (clicks, scrolls, actions) for \`margin report\`
      --stdout        with report: print the report instead of writing a file
  -h, --help          show this help

Running margin again for the same repo reuses the open server and just opens a tab.`;

const FIRST_PORT = 4747;
const PORTS_TO_TRY = 20;

function fail(message: string): never {
  console.error(`margin: ${message}`);
  process.exit(1);
}

function readArgs() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        repo: { type: 'string', short: 'C' },
        port: { type: 'string', short: 'p' },
        record: { type: 'boolean', short: 'r' },
        stdout: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (e) {
    return fail(`${e instanceof Error ? e.message : e}\n\n${USAGE}`);
  }
}

function openBrowser(url: string): void {
  if (process.env['MARGIN_NO_OPEN']) return;
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  execFile(opener, [url], () => {});
}

/** What is listening on a port: a Margin server (and for which repo), something else, or nothing. */
async function probe(port: number): Promise<Meta | 'other' | 'free'> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/meta`, { signal: AbortSignal.timeout(800) });
    const meta = (await res.json()) as Partial<Meta>;
    return meta.app === 'margin' ? (meta as Meta) : 'other';
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code;
    return code === 'ECONNREFUSED' ? 'free' : 'other';
  }
}

function listen(server: http.Server, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => resolve(true));
  });
}

async function resolveRefs(
  root: string,
  positionals: string[],
): Promise<{ base: string; head: string; title?: string }> {
  if (positionals[0] === 'pr') {
    const pr = positionals[1] ?? fail('usage: margin pr <number|url>');
    console.log(`margin: fetching pull request ${pr}…`);
    return prRefs(root, pr).catch((e: Error) => fail(e.message));
  }
  const [argBase, argHead] = positionals;
  const [base, head] = await Promise.all([argBase ?? guessBase(root), argHead ?? currentBranch(root)]);
  for (const ref of [base, head]) {
    if (!(await isValidRef(ref, root))) fail(`unknown branch or commit "${ref ?? '(none)'}"`);
  }
  return { base: base!, head };
}

async function report(toStdout: boolean): Promise<void> {
  const sessions = await readSessions();
  const markdown = buildReport(sessions);
  if (toStdout) return void process.stdout.write(markdown);
  const file = await saveReport(markdown);
  console.log(`margin: report from ${sessions.length} session(s) in ${sessionsDir()} → ${file}`);
}

const { values, positionals } = readArgs();
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
if (positionals[0] === 'report') {
  await report(!!values.stdout);
  process.exit(0);
}
if (positionals[0] === 'analytics') {
  const arg = positionals[1];
  if (arg !== undefined && arg !== 'on' && arg !== 'off') fail('usage: margin analytics [on|off]');
  if (arg) await setAnalytics(arg === 'on');
  console.log(await describeStats());
  process.exit(0);
}
const record = !!values.record || process.env['MARGIN_RECORD'] === '1';

// The shell expands "~" in `-C ~/x` but not in `--repo=~/x`, so handle it here too.
const cwd = values.repo ? path.resolve(values.repo.replace(/^~(?=$|\/)/, os.homedir())) : process.cwd();
if (!existsSync(cwd)) fail(`no such folder: ${cwd}`);
const root = (await repoRoot(cwd)) ?? fail(`not a git repository: ${cwd}`);
const { base, head, title } = await resolveRefs(root, positionals);
const query = `?${new URLSearchParams({ base, head })}`;
const label = `${title ? `"${title}" — ` : ''}${base}...${head} in ${path.basename(root)}`;

// One server per repo on a stable port, so saved page settings carry over and re-running reuses it.
const firstPort = Number(values.port ?? process.env['MARGIN_PORT']) || FIRST_PORT;
const server = http.createServer(createHandler({ root, reviewsDir: await reviewsDir(root), base, head, record }));
for (let port = firstPort; port < firstPort + PORTS_TO_TRY; port++) {
  const found = await probe(port);
  // Reuse a server for this repo only if it records (or doesn't) the same way.
  if (typeof found === 'object' && found.root === root && !!found.record === record) {
    const url = `http://127.0.0.1:${port}/${query}`;
    console.log(`margin: already running for ${path.basename(root)}; opening ${label} → ${url}`);
    openBrowser(url);
    process.exit(0);
  }
  if (found === 'free' && (await listen(server, port))) {
    const url = `http://127.0.0.1:${port}/${query}`;
    console.log(`margin: ${label} → ${url}  (Ctrl+C to stop)`);
    if (record) console.log(`margin: recording usage to ${sessionsDir()}; run \`margin report\` afterwards`);
    const notice = await firstRunNotice();
    if (notice) console.log(notice);
    // Send finished days now and then while the server runs; failures are retried next time.
    const send = (): void => void uploadStats().catch(() => {});
    send();
    setInterval(send, 6 * 60 * 60 * 1000).unref();
    openBrowser(url);
    break;
  }
}
if (!server.listening) fail(`no free port between ${firstPort} and ${firstPort + PORTS_TO_TRY - 1}`);
