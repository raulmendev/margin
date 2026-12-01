import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parsePatch } from '../diff/parse.ts';
import {
  currentBranch,
  diff,
  fileOnDisk,
  guessBase,
  isCheckedOut,
  isSafeRef,
  isValidRef,
  listBranches,
  listCommits,
  repoRoot,
  uncommittedPaths,
} from './git.ts';

describe('isSafeRef', () => {
  it('rejects values git could read as options or that are not refs', () => {
    expect(isSafeRef('feature/login')).toBe(true);
    expect(isSafeRef('--output=/tmp/x')).toBe(false);
    expect(isSafeRef('a b')).toBe(false);
    expect(isSafeRef('')).toBe(false);
    expect(isSafeRef(null)).toBe(false);
  });
});

describe('against a real repository', () => {
  let dir: string;
  const run = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, stdio: 'pipe' });

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'margin-test-'));
    run('init', '-q', '-b', 'main');
    writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    run('add', '.');
    run('commit', '-qm', 'init');
    run('checkout', '-qb', 'feature');
    writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
    run('commit', '-qam', 'two');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('finds the repo, current branch and default base', async () => {
    expect(await repoRoot(dir)).toBe(
      execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir }).toString().trim(),
    );
    expect(await currentBranch(dir)).toBe('feature');
    expect(await guessBase(dir)).toBe('main');
    expect((await listBranches(dir)).branches).toEqual(expect.arrayContaining(['main', 'feature']));
  });

  it('marks remote branches that mirror a local one, and only those', async () => {
    run('branch', 'x');
    run('branch', 'topic/x');
    run('update-ref', 'refs/remotes/origin/feature', 'HEAD');
    run('update-ref', 'refs/remotes/origin/only-remote', 'HEAD');
    const { branches, remoteCopies } = await listBranches(dir);
    expect(branches).toEqual(expect.arrayContaining(['x', 'topic/x', 'origin/feature', 'origin/only-remote']));
    expect(remoteCopies).toEqual(['origin/feature']);
    run('branch', '-q', '-D', 'x', 'topic/x');
    run('update-ref', '-d', 'refs/remotes/origin/feature');
    run('update-ref', '-d', 'refs/remotes/origin/only-remote');
  });

  it('validates refs against the repo', async () => {
    expect(await isValidRef('main', dir)).toBe(true);
    expect(await isValidRef('nope', dir)).toBe(false);
  });

  it('diffs from where the branch split off', async () => {
    const patch = await diff(dir, { base: 'main', head: 'feature', mode: 'pr', context: 3, ignoreWhitespace: false });
    expect(patch).toContain('+two');
  });

  describe('picking commits', () => {
    const opts = { base: 'main', head: 'multi', mode: 'pr' as const, context: 3, ignoreWhitespace: false };
    const sha = (ref: string): string => execFileSync('git', ['rev-parse', ref], { cwd: dir }).toString().trim();
    beforeAll(() => {
      run('checkout', '-qb', 'multi');
      writeFileSync(path.join(dir, 'b.txt'), 'bee\n');
      run('add', 'b.txt');
      run('commit', '-qm', 'add b');
      writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\nthree\n');
      run('commit', '-qam', 'three');
    });
    afterAll(() => {
      run('checkout', '-q', 'feature');
      run('branch', '-q', '-D', 'multi');
    });

    it('lists the commits the base lacks, oldest first', async () => {
      const { commits, truncated } = await listCommits(dir, 'main', 'multi');
      expect(commits.map((c) => c.subject)).toEqual(['two', 'add b', 'three']);
      expect(commits[0]).toMatchObject({ sha: sha('multi~2'), author: 't', merge: false });
      expect(truncated).toBe(false);
      expect((await listCommits(dir, 'multi', 'main')).commits).toEqual([]);
    });

    it('diffs one commit against its parent', async () => {
      const one = sha('multi~1');
      const files = parsePatch(await diff(dir, { ...opts, commits: { from: one, to: one } }));
      expect(files.map((f) => f.path)).toEqual(['b.txt']);
    });

    it('diffs a run of commits together', async () => {
      const patch = await diff(dir, { ...opts, commits: { from: sha('multi~1'), to: sha('multi') } });
      expect(patch).toContain('+bee');
      expect(patch).toContain('+three');
      expect(patch).not.toContain('+two');
    });

    it("diffs a repo's first commit against nothing", async () => {
      const root = sha('main');
      expect(await diff(dir, { ...opts, commits: { from: root, to: root } })).toContain('+one');
    });
  });

  it('returns null outside a repository', async () => {
    expect(await repoRoot(tmpdir())).toBeNull();
  });

  describe('with uncommitted changes', () => {
    const opts = { base: 'main', head: 'feature', mode: 'pr' as const, context: 3, ignoreWhitespace: false };
    beforeAll(() => {
      writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\nthree\n');
      writeFileSync(path.join(dir, 'new.txt'), 'brand new\n');
      writeFileSync(path.join(dir, '.gitignore'), 'ignored.txt\n');
      writeFileSync(path.join(dir, 'ignored.txt'), 'secret\n');
      writeFileSync(path.join(dir, 'dump.csv'), 'a,b\n'.repeat(300_000));
      writeFileSync(path.join(dir, 'café.txt'), 'hola\n');
    });
    afterAll(() => {
      run('checkout', '--', 'a.txt');
      for (const f of ['new.txt', '.gitignore', 'ignored.txt', 'dump.csv', 'café.txt']) unlinkSync(path.join(dir, f));
    });

    it('belong to the branch that is checked out', async () => {
      expect(await isCheckedOut(dir, 'feature')).toBe(true);
      expect(await isCheckedOut(dir, 'HEAD')).toBe(true);
      expect(await isCheckedOut(dir, 'main')).toBe(false);
    });

    it('lists edited and new files, not ignored ones, and leaves out new files over 1 MB', async () => {
      const { paths, skipped } = await uncommittedPaths(dir);
      expect(paths.sort()).toEqual(['.gitignore', 'a.txt', 'café.txt', 'new.txt']);
      expect(skipped).toEqual(['dump.csv']);
    });

    it('keeps non-ASCII file names readable', async () => {
      const files = parsePatch(await diff(dir, { ...opts, worktree: true }));
      expect(files.map((f) => f.path)).toContain('café.txt');
      expect(files.map((f) => f.path)).not.toContain('dump.csv');
    });

    it('leaves them out unless asked', async () => {
      const patch = await diff(dir, opts);
      expect(patch).not.toContain('+three');
      expect(patch).not.toContain('new.txt');
    });

    it('diffs to the files on disk, with untracked files as added', async () => {
      const patch = await diff(dir, { ...opts, worktree: true });
      expect(patch).toContain('+two');
      expect(patch).toContain('+three');
      expect(patch).toMatch(/diff --git a\/new\.txt b\/new\.txt\nnew file mode/);
      expect(patch).toContain('+brand new');
      expect(patch).not.toContain('b/ignored.txt');
    });

    it('reads files from disk, never outside the repo', async () => {
      expect(await fileOnDisk(dir, 'new.txt')).toBe('brand new\n');
      await expect(fileOnDisk(dir, '../../etc/hosts')).rejects.toThrow();
    });
  });
});
