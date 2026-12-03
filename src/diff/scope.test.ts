import { describe, expect, it } from 'vitest';
import { enclosingLines, hunkScope, MAX_SCOPE } from './scope.ts';
import type { Hunk } from './types.ts';

const lines = (s: string): string[] => s.replace(/^\n/, '').split('\n');
/** The scope of the line containing `marker`, as text. */
const scopeAt = (content: string[], marker: string): string[] => {
  const i = content.findIndex((l) => l.includes(marker));
  const indent = content[i]!.length - content[i]!.trimStart().length;
  return enclosingLines(content, i + 1, indent).map((s) => s.text.trim());
};

describe('enclosingLines', () => {
  it('finds class, method and loop, outermost first, skipping siblings', () => {
    const src = lines(`
export class Cart {
  total = 0;

  add(items: Item[]) {
    if (!items.length) {
      return;
    }
    for (const item of items) {
      // keep a running total
      this.total += item.price;
      HERE();
    }
  }
}`);
    expect(scopeAt(src, 'HERE')).toEqual([
      'export class Cart {',
      'add(items: Item[]) {',
      'for (const item of items) {',
    ]);
  });

  it('gives line numbers in the file', () => {
    const src = lines(`
function a() {
  b();
}`);
    expect(enclosingLines(src, 3, 2)).toEqual([{ num: 1, text: 'function a() {' }]);
  });

  it('takes the line that opens a multi-line signature, not its closing paren', () => {
    const src = lines(`
function build(
  name: string,
  size: number,
) {
  HERE();
}`);
    expect(scopeAt(src, 'HERE')).toEqual(['function build(']);
  });

  it('shows else and the if it belongs to', () => {
    const src = lines(`
function f() {
  if (a) {
    one();
  } else {
    HERE();
  }
}`);
    expect(scopeAt(src, 'HERE')).toEqual(['function f() {', 'if (a) {', '} else {']);
  });

  it('includes anonymous functions and callbacks', () => {
    const src = lines(`
describe('cart', () => {
  it('adds', async () => {
    items.forEach((item) => {
      HERE();
    });
  });
});`);
    expect(scopeAt(src, 'HERE')).toEqual([
      "describe('cart', () => {",
      "it('adds', async () => {",
      'items.forEach((item) => {',
    ]);
  });

  it('works by indentation for Python', () => {
    const src = lines(`
class Shop:
    def checkout(self):
        # comment at a lower indent is not a block
        while True:
            HERE()`);
    expect(scopeAt(src, 'HERE')).toEqual(['class Shop:', 'def checkout(self):', 'while True:']);
  });

  it('has nothing for top-level code', () => {
    expect(scopeAt(lines('const a = 1;\nHERE();'), 'HERE')).toEqual([]);
  });

  it('keeps the innermost blocks when nesting is deep', () => {
    const depth = MAX_SCOPE + 3;
    const src = [
      ...Array.from({ length: depth }, (_, d) => `${'  '.repeat(d)}block${d} {`),
      `${'  '.repeat(depth)}HERE();`,
    ];
    const got = scopeAt(src, 'HERE');
    expect(got).toHaveLength(MAX_SCOPE);
    expect(got.at(-1)).toBe(`block${depth - 1} {`);
  });
});

describe('hunkScope', () => {
  it('uses the least indented line of the hunk, so the scope holds all of it', () => {
    const src = lines(`
class A {
  one() {
    x();
  }
  two() {
    y();
  }
}`);
    const hunk = { newStart: 4, lines: [{ text: '  }' }, { text: '  two() {' }, { text: '    y();' }] } as Hunk;
    expect(hunkScope(hunk, src).map((s) => s.text)).toEqual(['class A {']);
  });
});
