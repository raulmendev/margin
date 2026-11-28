// Review state (notes, viewed files, summary) saved per branch pair inside the repo's .git folder:
// it survives restarts and browser changes, stays with the repo, and git never commits it.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Review } from '../shared/api.ts';
import { git } from './git.ts';

export const MAX_REVIEW_BYTES = 5 * 1024 * 1024;

/** `.git/margin`, using the common git dir so all worktrees of a repo share their notes. */
export async function reviewsDir(root: string): Promise<string> {
  const common = (await git(['rev-parse', '--git-common-dir'], root)).trim();
  return path.join(path.resolve(root, common), 'margin');
}

const fileFor = (dir: string, pair: string): string => path.join(dir, `${encodeURIComponent(pair)}.json`);

export async function readReview(dir: string, pair: string): Promise<Review | null> {
  try {
    return parseReview(await readFile(fileFor(dir, pair), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

/** Write to a temp file and rename, so a crash mid-write never leaves a half-written review. */
export async function writeReview(dir: string, pair: string, review: Review): Promise<void> {
  await mkdir(dir, { recursive: true });
  const file = fileFor(dir, pair);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(review, null, 2));
  await rename(tmp, file);
}

/** Parse and shape-check a review; throws on anything that isn't one. */
export function parseReview(json: string): Review {
  const r = JSON.parse(json) as Partial<Review>;
  if (
    !r ||
    typeof r !== 'object' ||
    !Array.isArray(r.viewed) ||
    !Array.isArray(r.notes) ||
    typeof r.summary !== 'string'
  ) {
    throw new Error('not a review');
  }
  return { viewed: r.viewed, notes: r.notes, summary: r.summary };
}
