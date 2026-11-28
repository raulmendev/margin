// Showing more of a file around its changes: the unchanged lines git left out between hunks,
// above the first one (imports, usually) and below the last.
//
// A gap k sits before hunk k; gap hunks.length is the rest of the file after the last hunk.
// Lines revealed from a gap are plain context lines added to the diff model, so everything else
// (notes, search, split view, syntax colours) treats them like any other line.

import { indexLine, type RawDiffLine } from './parse.ts';
import type { DiffFile, Hunk } from './types.ts';

export const EXPAND_STEP = 20;

export type ExpandDirection = 'down' | 'up' | 'all';

export interface Gap {
  index: number;
  /** First and one-past-last hidden line, numbered in the new file. */
  from: number;
  to: number | null;
  /** Hidden lines, or null when the file length isn't known yet (the gap after the last hunk). */
  size: number | null;
}

/** Where the line after a hunk falls, in old and new numbering. */
function after(h: Hunk): { o: number; n: number } {
  let o = 0;
  let n = 0;
  for (const l of h.lines) {
    if (l.t !== 'add') o++;
    if (l.t !== 'del') n++;
  }
  return { o: h.oldStart + o, n: h.newStart + n };
}

/** Whether a file can show more context: a changed text file whose diff leaves lines out. */
export const canExpand = (f: DiffFile): boolean =>
  !f.binary && f.hunks.length > 0 && f.status !== 'A' && f.status !== 'D';

/** The hidden stretches of a file. `lineCount` (new file) is needed to size the one after the last hunk. */
export function gapsOf(f: DiffFile, lineCount?: number): Gap[] {
  if (!canExpand(f)) return [];
  const gaps: Gap[] = [];
  for (let k = 0; k <= f.hunks.length; k++) {
    const from = k === 0 ? 1 : after(f.hunks[k - 1]!).n;
    const to = k < f.hunks.length ? f.hunks[k]!.newStart : lineCount === undefined ? null : lineCount + 1;
    const size = to === null ? null : to - from;
    if (size === null || size > 0) gaps.push({ index: k, from, to, size });
  }
  return gaps;
}

/**
 * Reveal lines from gap k: `down` takes them from the top of the gap (the start of the file for
 * gap 0), `up` from the bottom (just above the next hunk), `all` the whole gap. `content` is the
 * new version of the file, one string per line. Mutates the file and re-indexes its lines.
 */
export function expandGap(f: DiffFile, k: number, dir: ExpandDirection, content: string[], step = EXPAND_STEP): void {
  const gap = gapsOf(f, content.length).find((g) => g.index === k);
  if (!gap || gap.to === null) return;
  const hunks = f.hunks;
  // Unchanged lines keep the same distance between old and new numbering across a gap.
  const offset = k === 0 ? hunks[0]!.oldStart - hunks[0]!.newStart : after(hunks[k - 1]!).o - gap.from;
  const start = dir === 'up' ? Math.max(gap.to - step, gap.from) : gap.from;
  const end = dir === 'down' ? Math.min(gap.from + step, gap.to) : gap.to;
  const revealed: RawDiffLine[] = [];
  for (let n = start; n < end; n++) revealed.push({ t: 'ctx', text: content[n - 1] ?? '', o: n + offset, n });

  const prev = k > 0 && start === gap.from ? hunks[k - 1]! : null;
  const next = k < hunks.length && end === gap.to ? hunks[k]! : null;
  if (prev && next) {
    // The gap is gone: the two hunks become one.
    prev.lines.push(...(revealed as Hunk['lines']), ...next.lines);
    hunks.splice(k, 1);
  } else if (prev) {
    prev.lines.push(...(revealed as Hunk['lines']));
  } else if (next) {
    next.lines.unshift(...(revealed as Hunk['lines']));
    next.oldStart = start + offset;
    next.newStart = start;
  } else {
    hunks.splice(k, 0, {
      oldStart: start + offset,
      newStart: start,
      newLen: 0,
      fn: '',
      lines: revealed as Hunk['lines'],
    });
  }
  reindex(f);
}

/** After hunks change shape: fresh ids, keys and lengths, and drop derived data so it is rebuilt. */
function reindex(f: DiffFile): void {
  f.hunks.forEach((h, hi) => {
    h.lines = h.lines.map((l, li) => indexLine(l, f.i, hi, li, f.path));
    h.newLen = h.lines.filter((l) => l.t !== 'del').length;
  });
  f.prepared = false;
  delete f.lineAt;
}
