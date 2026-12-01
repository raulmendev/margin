import { execFile } from 'node:child_process';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CommitRange, Commits, CompareMode } from '../shared/api.ts';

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

/**
 * Local and remote branches, most recently committed first, plus the remote ones that only
 * mirror a local branch of the same name (origin/x next to x).
 */
export async function listBranches(root: string): Promise<{ branches: string[]; remoteCopies: string[] }> {
  const out = await git(
    ['for-each-ref', '--sort=-committerdate', '--format=%(refname)', 'refs/heads', 'refs/remotes'],
    root,
  );
  const refs = out.split('\n').filter((r) => r && !r.endsWith('/HEAD'));
  const locals = new Set(refs.filter((r) => r.startsWith('refs/heads/')).map((r) => r.slice('refs/heads/'.length)));
  const branches = refs.map((r) => r.replace(/^refs\/(heads|remotes)\//, ''));
  // A remote branch is "<remote>/<name>"; it's a copy when a local <name> exists.
  const remoteCopies = refs
    .filter((r) => r.startsWith('refs/remotes/'))
    .map((r) => r.slice('refs/remotes/'.length))
    .filter((b) => locals.has(b.slice(b.indexOf('/') + 1)));
  return { branches, remoteCopies };
}

/** A branch can have thousands of commits; the picker lists the newest ones. */
export const MAX_COMMITS = 300;

/** Commits on `head` that `base` doesn't have, oldest first: the commits a PR would list. */
export async function listCommits(root: string, base: string, head: string): Promise<Commits> {
  // Fields split by \x1f, records by \x1e: neither appears in a commit subject or a name.
  const out = await git(
    [
      'log',
      '--no-color',
      `--max-count=${MAX_COMMITS + 1}`,
      '--format=%H%x1f%h%x1f%an%x1f%ct%x1f%P%x1f%s%x1e',
      `${base}..${head}`,
      '--',
    ],
    root,
  );
  const rows = out
    .split('\x1e')
    .map((r) => r.replace(/^\n/, ''))
    .filter(Boolean);
  const commits = rows.slice(0, MAX_COMMITS).map((row) => {
    const [sha = '', short = '', author = '', date = '0', parents = '', subject = ''] = row.split('\x1f');
    return { sha, short, subject, author, date: Number(date), merge: parents.trim().includes(' ') };
  });
  return { commits: commits.reverse(), truncated: rows.length > MAX_COMMITS };
}

/** What `from` was built on: its first parent, or an empty tree for a repo's first commit. */
async function parentOf(root: string, from: string): Promise<string> {
  try {
    return (await git(['rev-parse', '--verify', '--quiet', `${from}^`], root)).trim();
  } catch {
    return (await git(['hash-object', '-t', 'tree', '/dev/null'], root)).trim();
  }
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

/** A file as it is on disk now, for showing more context around uncommitted changes. */
export async function fileOnDisk(root: string, filePath: string): Promise<string> {
  if (!filePath || filePath.includes('\0')) throw new Error('bad path');
  const [realRoot, real] = await Promise.all([realpath(root), realpath(path.resolve(root, filePath))]);
  // Through "..", or a symlink, a path could point outside the repo.
  if (!real.startsWith(realRoot + path.sep)) throw new Error('bad path');
  if ((await stat(real)).size > MAX_FILE_BYTES) throw new Error('file too large');
  return readFile(real, 'utf8');
}

/** Uncommitted changes belong to `head` only when it is the branch checked out here. */
export async function isCheckedOut(root: string, head: string): Promise<boolean> {
  return head === 'HEAD' || head === (await currentBranch(root));
}

/** At most this many new files are shown, so a missing .gitignore can't flood the page. */
const MAX_UNTRACKED = 300;
/** A new file bigger than this is likely a dump or a log, not code to review. */
const MAX_UNTRACKED_BYTES = 1024 * 1024;

/**
 * New files git doesn't track yet (and doesn't ignore): those to show as added, and those left out
 * for size or count. A nested repo shows up as "dir/" and is skipped altogether.
 */
async function untrackedFiles(root: string): Promise<{ shown: string[]; skipped: string[] }> {
  const out = await git(['ls-files', '--others', '--exclude-standard', '-z'], root);
  const files = out.split('\0').filter((f) => f && !f.endsWith('/'));
  const sizes = await mapLimit(files, 16, (f) =>
    stat(path.join(root, f)).then(
      (s) => s.size,
      () => 0,
    ),
  );
  const shown: string[] = [];
  const skipped: string[] = [];
  files.forEach((f, i) => (shown.length < MAX_UNTRACKED && sizes[i]! <= MAX_UNTRACKED_BYTES ? shown : skipped).push(f));
  return { shown, skipped };
}

/** Paths with changes not yet committed (edited, staged, deleted or new), and new files left out. */
export async function uncommittedPaths(root: string): Promise<{ paths: string[]; skipped: string[] }> {
  const [changed, untracked] = await Promise.all([
    git(['diff', '--name-only', '-z', 'HEAD', '--'], root),
    untrackedFiles(root),
  ]);
  return { paths: [...changed.split('\0').filter(Boolean), ...untracked.shown], skipped: untracked.skipped };
}

export interface DiffOptions {
  base: string;
  head: string;
  mode: CompareMode;
  context: number;
  ignoreWhitespace: boolean;
  /** Compare against the files on disk (head must be checked out), including untracked ones. */
  worktree?: boolean;
  /** Only these commits' changes, instead of the whole branch; `base`, `head`, `mode` and `worktree` are ignored. */
  commits?: CommitRange;
}

export async function diff(root: string, o: DiffOptions): Promise<string> {
  // quotePath=false: git otherwise writes "café" as "caf\303\251", which the parser can't read back.
  const args = ['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '-M', `-U${o.context}`];
  if (o.ignoreWhitespace) args.push('-w');
  if (o.commits) return git([...args, await parentOf(root, o.commits.from), o.commits.to, '--'], root);
  if (!o.worktree) return git([...args, `${o.base}${o.mode === 'tips' ? '..' : '...'}${o.head}`, '--'], root);
  // `--merge-base` compares from where the branch split off, like `base...head`, but to the files on disk.
  const [tracked, added] = await Promise.all([
    git([...args, ...(o.mode === 'tips' ? [] : ['--merge-base']), o.base, '--'], root),
    untrackedFiles(root).then(({ shown }) => mapLimit(shown, 8, (file) => diffNew(root, args, file))),
  ]);
  return [tracked, ...added].join('');
}

/** An untracked file as an added file. `--no-index` exits with 1 when the files differ, which they always do. */
function diffNew(root: string, args: string[], file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...args, '--no-index', '--', '/dev/null', file],
      { cwd: root, maxBuffer: MAX_BUFFER },
      (err, stdout, stderr) => {
        if (err && err.code !== 1) reject(new Error((stderr || err.message).trim()));
        else resolve(stdout);
      },
    );
  });
}

/** `fn` over `items`, at most `limit` at a time, results in order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
