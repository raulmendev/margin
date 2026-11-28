import { describe, expect, it } from 'vitest';
import { expandGap, gapsOf } from './expand.ts';
import { parsePatch } from './parse.ts';

// New file: 60 lines, "line 1" … "line 60"; line 30 changed, and line 50 added (so old has 59).
const CONTENT = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`);
const PATCH = `diff --git a/f.ts b/f.ts
--- a/f.ts
+++ b/f.ts
@@ -27,7 +27,7 @@
 line 27
 line 28
 line 29
-old 30
+line 30
 line 31
 line 32
 line 33
@@ -46,6 +46,7 @@
 line 46
 line 47
 line 48
+line 49
 line 50
 line 51
 line 52
`;

const fresh = () => parsePatch(PATCH)[0]!;
const texts = (f: ReturnType<typeof fresh>) => f.hunks.map((h) => h.lines.map((l) => l.text));

describe('gapsOf', () => {
  it('finds the hidden stretches above, between and after the hunks', () => {
    expect(gapsOf(fresh(), 60)).toEqual([
      { index: 0, from: 1, to: 27, size: 26 },
      { index: 1, from: 34, to: 46, size: 12 },
      { index: 2, from: 53, to: 61, size: 8 },
    ]);
  });

  it("can't size the last gap until the file length is known", () => {
    expect(gapsOf(fresh()).at(-1)).toEqual({ index: 2, from: 53, to: null, size: null });
  });
});

describe('expandGap', () => {
  it('shows the start of the file (the imports) as its own hunk', () => {
    const f = fresh();
    expandGap(f, 0, 'down', CONTENT, 5);
    expect(f.hunks).toHaveLength(3);
    expect(texts(f)[0]).toEqual(['line 1', 'line 2', 'line 3', 'line 4', 'line 5']);
    expect(f.hunks[0]!.lines.map((l) => [l.o, l.n])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 4],
      [5, 5],
    ]);
    expect(gapsOf(f, 60)[0]).toEqual({ index: 1, from: 6, to: 27, size: 21 });
  });

  it('grows a hunk upwards, keeping old and new numbers in step', () => {
    const f = fresh();
    expandGap(f, 1, 'up', CONTENT, 3);
    const h = f.hunks[1]!;
    expect(h.newStart).toBe(43);
    expect(h.oldStart).toBe(43);
    expect(h.lines.slice(0, 3).map((l) => [l.text, l.o, l.n])).toEqual([
      ['line 43', 43, 43],
      ['line 44', 44, 44],
      ['line 45', 45, 45],
    ]);
  });

  it('merges two hunks when the gap between them is fully shown', () => {
    const f = fresh();
    expandGap(f, 1, 'all', CONTENT);
    expect(f.hunks).toHaveLength(1);
    expect(f.hunks[0]!.newLen).toBe(26);
    // after the added line 49, old numbering runs one behind new
    const l50 = f.hunks[0]!.lines.find((l) => l.text === 'line 50')!;
    expect([l50.o, l50.n]).toEqual([49, 50]);
  });

  it('shows the rest of the file after the last hunk, with numbers past the added line', () => {
    const f = fresh();
    expandGap(f, 2, 'all', CONTENT);
    const last = f.hunks.at(-1)!.lines.at(-1)!;
    expect([last.text, last.o, last.n]).toEqual(['line 60', 59, 60]);
    expect(gapsOf(f, 60).some((g) => g.index === 2)).toBe(false);
  });

  it('gives revealed lines fresh ids and stable note keys', () => {
    const f = fresh();
    expandGap(f, 0, 'all', CONTENT);
    const ids = f.hunks.flatMap((h) => h.lines.map((l) => l.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(f.hunks[0]!.lines[0]!.key).toBe('f.ts|new|1');
    expect(f.prepared).toBe(false);
  });
});
