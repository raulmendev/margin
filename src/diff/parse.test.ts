import { describe, expect, it } from 'vitest';
import { parsePatch, treeOrder, unquote } from './parse.ts';

const PATCH = `diff --git a/src/b.ts b/src/b.ts
index 1111111..2222222 100644
--- a/src/b.ts
+++ b/src/b.ts
@@ -10,4 +10,5 @@ export class B {
   keep();
-  oldCall();
+  newCall();
+  extra();
   end();
\\ No newline at end of file
diff --git a/README.md b/docs/README.md
similarity index 100%
rename from README.md
rename to docs/README.md
diff --git a/src/a/new.ts b/src/a/new.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/a/new.ts
@@ -0,0 +1 @@
+export const x = 1;
diff --git a/logo.png b/logo.png
deleted file mode 100644
index 4444444..0000000
Binary files a/logo.png and /dev/null differ
`;

describe('parsePatch', () => {
  const files = parsePatch(PATCH);
  const byPath = (p: string) => files.find((f) => f.path === p)!;

  it('sorts files like the sidebar: folders first, then alphabetically', () => {
    expect(files.map((f) => f.path)).toEqual(['docs/README.md', 'src/a/new.ts', 'src/b.ts', 'logo.png']);
    expect(files.map((f) => f.i)).toEqual([0, 1, 2, 3]);
  });

  it('reads status, rename, binary and counts', () => {
    expect(byPath('docs/README.md')).toMatchObject({
      status: 'R',
      oldPath: 'README.md',
      similarity: '100%',
      hunks: [],
    });
    expect(byPath('src/a/new.ts')).toMatchObject({ status: 'A', add: 1, del: 0 });
    expect(byPath('logo.png')).toMatchObject({ status: 'D', binary: true, path: 'logo.png' });
    expect(byPath('src/b.ts')).toMatchObject({ status: 'M', add: 2, del: 1 });
  });

  it('numbers lines on both sides and keys them by side and number', () => {
    const [hunk] = byPath('src/b.ts').hunks;
    expect(hunk).toMatchObject({ oldStart: 10, newStart: 10, newLen: 5, fn: 'export class B {' });
    expect(hunk!.lines.map((l) => [l.t, l.o, l.n, l.key])).toEqual([
      ['ctx', 10, 10, 'src/b.ts|new|10'],
      ['del', 11, undefined, 'src/b.ts|old|11'],
      ['add', undefined, 11, 'src/b.ts|new|11'],
      ['add', undefined, 12, 'src/b.ts|new|12'],
      ['ctx', 12, 13, 'src/b.ts|new|13'],
    ]);
    expect(hunk!.lines.at(-1)!.noEol).toBe(true);
  });

  it('flags lockfiles and huge diffs as big', () => {
    const [lock] = parsePatch(
      `diff --git a/package-lock.json b/package-lock.json\n--- a/package-lock.json\n+++ b/package-lock.json\n@@ -1 +1 @@\n-a\n+b\n`,
    );
    expect(lock!.big).toBe(true);
  });

  it('returns nothing for an empty diff', () => {
    expect(parsePatch('')).toEqual([]);
  });
});

describe('treeOrder', () => {
  it('puts folders before files at the same level', () => {
    expect(['z.ts', 'a/b.ts', 'a.ts'].sort(treeOrder)).toEqual(['a/b.ts', 'a.ts', 'z.ts']);
  });
});

describe('unquote', () => {
  it("decodes git's quoted paths and leaves plain ones alone", () => {
    expect(unquote('"a/caf\\u00e9.ts"')).toBe('a/café.ts');
    expect(unquote('a/plain.ts')).toBe('a/plain.ts');
  });
});
