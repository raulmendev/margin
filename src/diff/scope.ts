// The blocks a change sits in: the class, function, loop or condition lines above it, outermost
// first, like an editor's sticky scroll. Found by indentation, so it works the same in any language.

import type { Hunk } from './types.ts';

export interface ScopeLine {
  /** Line number in the new file. */
  num: number;
  text: string;
}

/** Deeply nested code still gets a readable header: the innermost blocks matter most. */
export const MAX_SCOPE = 6;

const TAB = 4;

/** Leading whitespace width, or null for a blank line. */
function indentOf(text: string): number | null {
  let w = 0;
  for (const ch of text) {
    if (ch === ' ') w++;
    else if (ch === '\t') w += TAB - (w % TAB);
    else return w;
  }
  return null;
}

const COMMENT = /^(\/\/|\/\*|\*|#(?![[!]|include|define|if|else|endif)|<!--|--)/;
/** Lines that close a block (`}`, `) {`, `]);`): they end something rather than open it. */
const CLOSER = /^[)\]}]/;
/** A closer that says nothing on its own: `}`, `) {`, `}) => {`, `]);`. `} else {` says something. */
const BARE_CLOSER = /^[)\]}\s,;]*(=>\s*)?[{([:]?\s*$/;

/**
 * The lines that open the blocks enclosing everything at `indent` or deeper just below line `below`,
 * outermost first. Walks up from `below - 1`, taking each line indented less than the last one taken.
 */
export function enclosingLines(content: string[], below: number, indent: number): ScopeLine[] {
  const found: ScopeLine[] = [];
  let limit = indent;
  for (let num = Math.min(below, content.length + 1) - 1; num >= 1 && limit > 0; num--) {
    const text = content[num - 1]!;
    const w = indentOf(text);
    if (w === null || w >= limit) continue;
    const code = text.trimStart();
    if (COMMENT.test(code)) continue;
    if (CLOSER.test(code)) {
      // `} else {` belongs with the `if` at its own indent, so keep looking at that indent too.
      if (!BARE_CLOSER.test(code)) found.push({ num, text });
      limit = w + 1;
      continue;
    }
    found.push({ num, text });
    limit = w;
  }
  return found.reverse().slice(-MAX_SCOPE);
}

/** The blocks a hunk sits in, from the new version of its file. */
export function hunkScope(h: Hunk, content: string[]): ScopeLine[] {
  let indent = Infinity;
  for (const l of h.lines) {
    const w = indentOf(l.text);
    if (w !== null && w < indent) indent = w;
  }
  return indent === Infinity ? [] : enclosingLines(content, h.newStart, indent);
}
