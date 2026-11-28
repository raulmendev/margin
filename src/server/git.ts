import { execFile } from 'node:child_process';
import type { CompareMode } from '../shared/api.ts';

const MAX_BUFFER = 512 * 1024 * 1024;
const BASE_GUESSES = ['main', 'master', 'develop', 'origin/main', 'origin/master'];

/** Run git in `cwd` (no shell) and return stdout; rejects with git's own error message. */
export function git(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: MAX_BUFFER }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim()));
      else resolve(stdout);
    });
  });
}

/** Refs reach git as separate arguments, but a leading "-" would still be read as an option. */
export function isSafeRef(ref: unknown): ref is string {
  return typeof ref === 'string' && ref.length > 0 && !ref.startsWith('-') && !/[\s\0]/.test(ref);
}

async function refExists(ref: string, cwd: string): Promise<boolean> {
  try {
    await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd);
    return true;
  } catch {
    return false;
  }
}

/** The one check every ref passes before it reaches `git diff`, from the CLI or over HTTP. */
export async function isValidRef(ref: unknown, cwd: string): Promise<boolean> {
  return isSafeRef(ref) && refExists(ref, cwd);
}

export async function repoRoot(cwd: string): Promise<string | null> {
  try {
    return (await git(['rev-parse', '--show-toplevel'], cwd)).trim();
  } catch {
    return null;
  }
}

export async function currentBranch(root: string): Promise<string> {
  return (await git(['branch', '--show-current'], root)).trim() || 'HEAD';
}

/** The first of main/master/develop/… that exists; checked in parallel. */
export async function guessBase(root: string): Promise<string | undefined> {
  const found = await Promise.all(BASE_GUESSES.map((ref) => refExists(ref, root)));
  return BASE_GUESSES[found.indexOf(true)];
}

/** Local and remote branches, most recently committed first. */
export async function listBranches(root: string): Promise<string[]> {
  const out = await git(
    ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'],
    root,
  );
  return out.split('\n').filter((b) => b && !b.endsWith('/HEAD'));
}

const MAX_FILE_BYTES = 8 * 1024 * 1024;

/** A file's content at a commit, for showing more context around a diff. */
export function fileAt(root: string, ref: string, filePath: string): Promise<string> {
  if (!filePath || filePath.includes('\0')) return Promise.reject(new Error('bad path'));
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['cat-file', 'blob', `${ref}:${filePath}`],
      { cwd: root, maxBuffer: MAX_FILE_BYTES },
      (err, stdout, stderr) => {
        if (err) reject(new Error((stderr || err.message).trim()));
        else resolve(stdout);
      },
    );
  });
}

export interface DiffOptions {
  base: string;
  head: string;
  mode: CompareMode;
  context: number;
  ignoreWhitespace: boolean;
}

export function diff(root: string, o: DiffOptions): Promise<string> {
  const range = `${o.base}${o.mode === 'tips' ? '..' : '...'}${o.head}`;
  const args = ['diff', '--no-color', '--no-ext-diff', '-M', `-U${o.context}`];
  if (o.ignoreWhitespace) args.push('-w');
  return git([...args, range, '--'], root);
}
