import { describe, expect, it } from 'vitest';
import { changeBlocks } from './change-blocks.ts';
import { parsePatch } from './parse.ts';
import { prepareFile, snippetFor } from './prepare.ts';

const PATCH = `diff --git a/svc.ts b/svc.ts
--- a/svc.ts
+++ b/svc.ts
@@ -1,5 +1,5 @@
 class Svc {
   find() {
-    return this.repo.find();
+    return this.users.find();
   }
-  remove() {}
 }
`;

describe('changeBlocks', () => {
  it('groups removed lines with the added lines that follow them', () => {
    const [file] = parsePatch(PATCH);
    const blocks = [...changeBlocks(file!.hunks[0]!.lines)].map((b) =>
      b.kind === 'ctx' ? 'ctx' : `-${b.dels.length}+${b.adds.length}`,
    );
    expect(blocks).toEqual(['ctx', 'ctx', '-1+1', 'ctx', '-1+0', 'ctx']);
  });
});

describe('prepareFile', () => {
  it('pairs edited lines, adds word diffs and syntax HTML', () => {
    const [file] = parsePatch(PATCH);
    prepareFile(file!);
    const lines = file!.hunks[0]!.lines;
    const del = lines.find((l) => l.t === 'del')!;
    expect(del.pair?.text).toContain('this.users.find()');
    expect(del.segs?.some(([t, c]) => c && t === 'repo')).toBe(true);
    expect(lines[0]!.html).toContain('<span class="sx-kw">class</span>');
  });
});

describe('snippetFor', () => {
  it("shows lead-in from the line's own side plus the old version of an edited line", () => {
    const [file] = parsePatch(PATCH);
    expect(snippetFor(file!, 'svc.ts|new|3')).toBe(
      ['  class Svc {', '    find() {', '-     return this.repo.find();', '+     return this.users.find();'].join('\n'),
    );
  });

  it('returns an empty snippet for a key that is not in the diff', () => {
    const [file] = parsePatch(PATCH);
    expect(snippetFor(file!, 'svc.ts|new|99')).toBe('');
  });
});
