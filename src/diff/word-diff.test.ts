import { describe, expect, it } from 'vitest';
import type { Segment } from './types.ts';
import { merge, wordDiff } from './word-diff.ts';

const changed = (segs: Segment[]) => segs.filter(([, c]) => c).map(([t]) => t);

describe('wordDiff', () => {
  it('marks only the words that changed', () => {
    const [left, right] = wordDiff('return this.repo.find();', 'return this.users.find();')!;
    expect(changed(left)).toEqual(['repo']);
    expect(changed(right)).toEqual(['users']);
  });

  it('keeps the full text of each side', () => {
    const a = 'import { A } from "x";';
    const b = 'import { A, B } from "x";';
    const [left, right] = wordDiff(a, b)!;
    expect(left.map(([t]) => t).join('')).toBe(a);
    expect(right.map(([t]) => t).join('')).toBe(b);
  });

  it('gives up when the lines share too little to be worth highlighting', () => {
    expect(wordDiff('const total = items.length;', 'throw new Error("nope");')).toBeNull();
  });

  it('gives up on empty lines', () => {
    expect(wordDiff('', 'x')).toBeNull();
  });
});

describe('merge', () => {
  it('joins runs and folds a space between two changes into the change', () => {
    expect(
      merge([
        ['a', false],
        ['b', true],
        [' ', false],
        ['c', true],
        ['d', false],
      ]),
    ).toEqual([
      ['a', false],
      ['b c', true],
      ['d', false],
    ]);
  });
});
