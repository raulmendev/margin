import type { Segment } from './types.ts';

const MAX_CELLS = 40_000; // tokens(a) × tokens(b): beyond this the LCS table costs more than it shows
const MIN_SHARED = 0.35; // below this share of common text, word highlights are just noise

const tokenize = (s: string): string[] => s.match(/\w+|\s+|[^\w\s]/g) ?? [];

/**
 * Word-level diff of a removed line against the added line it was paired with.
 * Returns segments for [removed, added], or null when the lines are too different to be useful.
 */
export function wordDiff(a: string, b: string): [Segment[], Segment[]] | null {
  const A = tokenize(a);
  const B = tokenize(b);
  if (!A.length || !B.length || A.length * B.length > MAX_CELLS) return null;

  // dp[i][j] = length of the longest common subsequence of A[i..] and B[j..], flattened.
  const cols = B.length + 1;
  const dp = new Uint16Array((A.length + 1) * cols);
  for (let i = A.length - 1; i >= 0; i--) {
    for (let j = B.length - 1; j >= 0; j--) {
      dp[i * cols + j] =
        A[i] === B[j] ? dp[(i + 1) * cols + j + 1]! + 1 : Math.max(dp[(i + 1) * cols + j]!, dp[i * cols + j + 1]!);
    }
  }

  const left: Segment[] = [];
  const right: Segment[] = [];
  let i = 0;
  let j = 0;
  let shared = 0;
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) {
      left.push([A[i]!, false]);
      right.push([B[j]!, false]);
      if (/\S/.test(A[i]!)) shared += A[i]!.length;
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j]! >= dp[i * cols + j + 1]!) left.push([A[i++]!, true]);
    else right.push([B[j++]!, true]);
  }
  while (i < A.length) left.push([A[i++]!, true]);
  while (j < B.length) right.push([B[j++]!, true]);

  const size = Math.max(a.replace(/\s/g, '').length, b.replace(/\s/g, '').length) || 1;
  if (shared / size < MIN_SHARED) return null;
  return [merge(left), merge(right)];
}

/** Join neighbouring tokens with the same flag; a whitespace gap between two changes joins the change. */
export function merge(tokens: Segment[]): Segment[] {
  const flags = tokens.map(([t, changed], k) => {
    const gap = !changed && !/\S/.test(t) && k > 0 && k < tokens.length - 1;
    return gap && tokens[k - 1]![1] && tokens[k + 1]![1] ? true : changed;
  });
  const out: Segment[] = [];
  tokens.forEach(([t], k) => {
    const last = out.at(-1);
    if (last && last[1] === flags[k]) last[0] += t;
    else out.push([t, flags[k]!]);
  });
  return out;
}
