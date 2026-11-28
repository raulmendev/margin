// Changed words and search matches are marked with the CSS Custom Highlight API instead of extra
// spans, so they layer over the syntax-colour spans without the two fighting over the markup.

import type { LineType } from '../diff/types.ts';
import { type FileView, type Match, state } from './state.ts';

const supported = 'highlights' in CSS;
const marks = supported
  ? { add: new Highlight(), del: new Highlight(), hit: new Highlight(), cur: new Highlight() }
  : null;

if (marks) {
  marks.hit.priority = 1;
  marks.cur.priority = 2;
  CSS.highlights.set('margin-wd-add', marks.add);
  CSS.highlights.set('margin-wd-del', marks.del);
  CSS.highlights.set('margin-hit', marks.hit);
  CSS.highlights.set('margin-cur', marks.cur);
}

/** StaticRanges for [start, end) character spans of a cell's text, from one walk of its text nodes. */
function rangesIn(cell: HTMLElement, spans: [number, number][]): StaticRange[] {
  const nodes: [Text, number][] = [];
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  let pos = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    nodes.push([node, pos]);
    pos += node.length;
  }
  const at = (offset: number, isEnd: boolean): [Text, number] | null => {
    for (const [node, p] of nodes) {
      if (isEnd ? offset <= p + node.length : offset < p + node.length) return [node, offset - p];
    }
    return null;
  };
  const out: StaticRange[] = [];
  for (const [s, e] of spans) {
    const a = at(s, false);
    const b = at(e, true);
    if (a && b)
      out.push(new StaticRange({ startContainer: a[0], startOffset: a[1], endContainer: b[0], endOffset: b[1] }));
  }
  return out;
}

export function clearWordRanges(f: FileView): void {
  for (const [h, r] of f.wordRanges) h.delete(r);
  f.wordRanges = [];
}

export function markChangedWords(f: FileView): void {
  clearWordRanges(f);
  if (!marks) return;
  for (const hunk of f.hunks) {
    for (const l of hunk.lines) {
      if (!l.segs) continue;
      const spans: [number, number][] = [];
      let pos = 0;
      for (const [t, changed] of l.segs) {
        if (changed && /\S/.test(t)) spans.push([pos, pos + t.length]);
        pos += t.length;
      }
      const mark = marks[l.t as Exclude<LineType, 'ctx'>];
      for (const cell of f.cells.get(l.id) ?? []) {
        for (const r of rangesIn(cell, spans)) {
          mark.add(r);
          f.wordRanges.push([mark, r]);
        }
      }
    }
  }
}

export const isShowing = (f: FileView): boolean => !f.collapsed && f.rendered;

const matchRanges = (m: Match): StaticRange[] =>
  (m.f.cells.get(m.l.id) ?? []).flatMap((cell) => rangesIn(cell, [[m.start, m.end]]));

/** Move only the "current match" mark. */
export function markCurrentMatch(): void {
  if (!marks) return;
  marks.cur.clear();
  const m = state.search.matches[state.search.idx];
  if (m && isShowing(m.f)) matchRanges(m).forEach((r) => marks.cur.add(r));
}

/** Re-mark every search match in files that are on the page. */
export function markMatches(): void {
  if (!marks) return;
  marks.hit.clear();
  for (const m of state.search.matches) {
    if (isShowing(m.f)) matchRanges(m).forEach((r) => marks.hit.add(r));
  }
  markCurrentMatch();
}
