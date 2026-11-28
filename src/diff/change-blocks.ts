import type { Line } from './types.ts';

export type ChangeBlock = { kind: 'ctx'; line: Line } | { kind: 'change'; dels: Line[]; adds: Line[] };

/**
 * A hunk is a run of context lines and change blocks (removed lines followed by added ones).
 * Split view rows, word-diff pairs and note snippets all line removed[i] up with added[i].
 */
export function* changeBlocks(lines: readonly Line[]): Generator<ChangeBlock> {
  let k = 0;
  while (k < lines.length) {
    if (lines[k]!.t === 'ctx') {
      yield { kind: 'ctx', line: lines[k++]! };
      continue;
    }
    const dels: Line[] = [];
    const adds: Line[] = [];
    while (k < lines.length && lines[k]!.t === 'del') dels.push(lines[k++]!);
    while (k < lines.length && lines[k]!.t === 'add') adds.push(lines[k++]!);
    yield { kind: 'change', dels, adds };
  }
}
