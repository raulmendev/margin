#!/usr/bin/env node
// margin: compare two git branches in the browser.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { currentBranch, guessBase, isValidRef, repoRoot } from './git.ts';
import { createHandler } from './routes.ts';

const USAGE = `Usage: margin [-C <repo>] [base] [head]

  base      branch, tag or commit to compare against (default: main or master)
  head      branch to review (default: the current branch)
  -C, --repo <path>   run against the repo at <path> instead of the current folder
  -h, --help          show this help`;

function fail(message: string): never {
  console.error(`margin: ${message}`);
  process.exit(1);
}

function readArgs() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: { repo: { type: 'string', short: 'C' }, help: { type: 'boolean', short: 'h' } },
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

const { values, positionals } = readArgs();
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}

// The shell expands "~" in `-C ~/x` but not in `--repo=~/x`, so handle it here too.
const cwd = values.repo ? path.resolve(values.repo.replace(/^~(?=$|\/)/, os.homedir())) : process.cwd();
if (!existsSync(cwd)) fail(`no such folder: ${cwd}`);
const root = (await repoRoot(cwd)) ?? fail(`not a git repository: ${cwd}`);

const [argBase, argHead] = positionals;
const [base, head] = await Promise.all([argBase ?? guessBase(root), argHead ?? currentBranch(root)]);
for (const ref of [base, head]) {
  if (!(await isValidRef(ref, root))) fail(`unknown ref "${ref ?? '(none)'}"`);
}

const server = http.createServer(createHandler({ root, base: base!, head }));
server.listen(Number(process.env['MARGIN_PORT']) || 0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  console.log(`margin: ${base}...${head} in ${path.basename(root)} → ${url}  (Ctrl+C to stop)`);
  openBrowser(url);
});
