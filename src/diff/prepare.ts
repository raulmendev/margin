import { highlightFile } from '../highlight/tokenizer.ts';
import { changeBlocks } from './change-blocks.ts';
import type { DiffFile, Line } from './types.ts';
import { wordDiff } from './word-diff.ts';

/** Work only needed once a file is actually shown: syntax colours, change pairs, word diffs. */
export function prepareFile(file: DiffFile): void {
  if (file.prepared) return;
  highlightFile(file);
  file.lineAt = new Map();
  for (const hunk of file.hunks) {
    hunk.lines.forEach((l, index) => file.lineAt!.set(l.key, { hunk, index }));
    for (const block of changeBlocks(hunk.lines)) {
      if (block.kind !== 'change') continue;
      const { dels, adds } = block;
      for (let p = 0; p < Math.min(dels.length, adds.length); p++) {
        const [del, add] = [dels[p]!, adds[p]!];
        del.pair = add;
        add.pair = del;
        const wd = wordDiff(del.text, add.text);
        if (wd) [del.segs, add.segs] = wd;
      }
    }
  }
  file.prepared = true;
}

const DIFF_SIGN = { add: '+', del: '-', ctx: ' ' } as const;

/**
 * The line as it reads in its own version of the file: two lines of lead-in from the same side,
 * plus its old/new counterpart when the line was changed rather than added. Used in exported notes.
 */
export function snippetFor(file: DiffFile, key: string): string {
  prepareFile(file);
  const at = file.lineAt!.get(key);
  if (!at) return '';
  const lines = at.hunk.lines;
  const line = lines[at.index]!;
  const other = line.t === 'del' ? 'add' : 'del';
  const lead = lines
    .slice(0, at.index)
    .filter((l) => l.t !== other)
    .slice(-2);
  let shown: Line[] = [...lead, line];
  if (line.pair) shown = line.t === 'add' ? [...lead, line.pair, line] : [...lead, line, line.pair];
  return shown.map((l) => `${DIFF_SIGN[l.t]} ${l.text}`).join('\n');
}
