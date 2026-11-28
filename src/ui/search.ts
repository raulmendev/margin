// Search across every line of the diff, with next/previous and a match count.

import { $ } from './dom.ts';
import { isShowing, markCurrentMatch, markMatches } from './highlights.ts';
import { renderBody, setCollapsed } from './render.ts';
import { type Match, state, visibleFiles } from './state.ts';

const MIN_QUERY = 2;
export const searchActive = (): boolean => state.search.q.length >= MIN_QUERY;

function findMatches(q: string): Match[] {
  if (q.length < MIN_QUERY) return [];
  const needle = q.toLowerCase();
  const matches: Match[] = [];
  for (const f of visibleFiles()) {
    for (const h of f.hunks) {
      for (const l of h.lines) {
        const hay = l.text.toLowerCase();
        for (let p = hay.indexOf(needle); p !== -1; p = hay.indexOf(needle, p + needle.length)) {
          matches.push({ f, l, start: p, end: p + needle.length });
        }
      }
    }
  }
  return matches;
}

/** Re-run the search. jump = true goes to the first match; otherwise stay on the same match if it still exists. */
export function runSearch(jump: boolean): void {
  const { search } = state;
  const prev = search.matches[search.idx];
  search.matches = findMatches(search.q);
  if (!search.matches.length) search.idx = -1;
  else if (!jump && prev) {
    search.idx = Math.max(
      0,
      search.matches.findIndex((m) => m.l.id === prev.l.id && m.start === prev.start),
    );
  } else search.idx = 0;
  updateCount();
  markMatches();
  if (jump && search.matches.length) focusMatch();
}

function updateCount(): void {
  const { q, matches, idx } = state.search;
  $('.search').classList.toggle('active', q.length >= MIN_QUERY);
  $('#qcount').textContent =
    q.length < MIN_QUERY ? '' : matches.length ? `${idx + 1} / ${matches.length}` : 'No matches';
}

export function stepMatch(dir: 1 | -1): void {
  const { matches } = state.search;
  if (!matches.length) return;
  state.search.idx = (state.search.idx + dir + matches.length) % matches.length;
  updateCount();
  focusMatch();
}

function focusMatch(): void {
  const m = state.search.matches[state.search.idx];
  if (!m) return;
  const { f } = m;
  if (isShowing(f)) markCurrentMatch();
  else {
    if (f.big) f.revealed = true;
    if (f.collapsed) setCollapsed(f, false, false);
    else renderBody(f);
    markMatches();
  }
  f.cells.get(m.l.id)?.[0]?.scrollIntoView({ block: 'center' });
}
