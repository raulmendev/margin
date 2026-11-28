import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentBranch, diff, guessBase, isSafeRef, isValidRef, listBranches, repoRoot } from './git.ts';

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
    expect(await listBranches(dir)).toEqual(expect.arrayContaining(['main', 'feature']));
  });

  it('validates refs against the repo', async () => {
    expect(await isValidRef('main', dir)).toBe(true);
    expect(await isValidRef('nope', dir)).toBe(false);
  });

  it('diffs from where the branch split off', async () => {
    const patch = await diff(dir, { base: 'main', head: 'feature', mode: 'pr', context: 3, ignoreWhitespace: false });
    expect(patch).toContain('+two');
  });

  it('returns null outside a repository', async () => {
    expect(await repoRoot(tmpdir())).toBeNull();
  });
});
