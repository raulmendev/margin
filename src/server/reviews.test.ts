import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Review } from '../shared/api.ts';
import { parseReview, readReview, reviewsDir, writeReview } from './reviews.ts';

describe('reviews on disk', () => {
  let repo: string;
  let dir: string;
  const review: Review = {
    viewed: ['src/a.ts'],
    notes: [
      {
        id: '1',
        key: 'src/a.ts|new|3',
        path: 'src/a.ts',
        side: 'new',
        line: 3,
        snippet: '+ x',
        text: 'why?',
        created: 1,
      },
    ],
    summary: 'Looks good',
  };

  beforeAll(async () => {
    repo = mkdtempSync(path.join(tmpdir(), 'margin-reviews-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    dir = await reviewsDir(repo);
  });
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it('lives in the repo’s .git folder', () => {
    expect(dir).toBe(path.join(repo, '.git', 'margin'));
  });

  it('returns null for a pair with nothing saved', async () => {
    expect(await readReview(dir, 'main...feature/x')).toBeNull();
  });

  it('round-trips a review per branch pair, with slashes in branch names', async () => {
    await writeReview(dir, 'main...feature/x', review);
    expect(await readReview(dir, 'main...feature/x')).toEqual(review);
    expect(await readReview(dir, 'main...feature/y')).toBeNull();
    expect(readdirSync(dir)).toEqual(['main...feature%2Fx.json']); // no temp files left behind
  });

  it('rejects anything that is not a review', () => {
    expect(() => parseReview('{"notes": "nope"}')).toThrow();
    expect(() => parseReview('not json')).toThrow();
  });
});
