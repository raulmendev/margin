// The commit picker: show the whole branch, one commit, or a run of commits.

import type { CommitRange, Commits } from '../shared/api.ts';
import { esc } from '../shared/html.ts';
import { $ } from './dom.ts';
import { state } from './state.ts';

export async function fetchCommits(base: string, head: string): Promise<Commits> {
  const res = await fetch(`/api/commits?${new URLSearchParams({ base, head })}`);
  return res.ok ? ((await res.json()) as Commits) : { commits: [], truncated: false };
}

/** Positions of the picked commits in the list, or null when they aren't in it (or none are picked). */
export function rangeIndexes(): [number, number] | null {
  if (!state.range) return null;
  const from = state.commits.findIndex((c) => c.sha === state.range!.from);
  const to = state.commits.findIndex((c) => c.sha === state.range!.to);
  return from < 0 || to < 0 ? null : [from, to];
}

/** The commits from list position `a` to `b`, in either order. */
export function rangeOf(a: number, b: number): CommitRange {
  return { from: state.commits[Math.min(a, b)]!.sha, to: state.commits[Math.max(a, b)]!.sha };
}

const shortSha = (sha: string): string => state.commits.find((c) => c.sha === sha)?.short ?? sha.slice(0, 7);

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function ago(seconds: number): string {
  const s = seconds - Date.now() / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [unit, size] of units) if (Math.abs(s) >= size) return relative.format(Math.round(s / size), unit);
  return relative.format(0, 'minute');
}

/** The picked commits by short SHA: "abc1234", or "abc1234…def5678". */
export function commitSpan(): string {
  const r = state.range;
  if (!r) return '';
  return r.from === r.to ? shortSha(r.from) : `${shortSha(r.from)}…${shortSha(r.to)}`;
}

/** What's on screen, for the toolbar button and the notes heading. */
export function rangeLabel(): string {
  const r = state.range;
  if (!r) return 'All commits';
  if (r.from === r.to) {
    const at = state.commits.findIndex((c) => c.sha === r.from);
    return at < 0 ? `Commit ${shortSha(r.from)}` : `Commit ${at + 1} of ${state.commits.length}`;
  }
  const at = rangeIndexes();
  const n = at ? at[1] - at[0] + 1 : 0;
  return n ? `${n} commits` : `${shortSha(r.from)}…${shortSha(r.to)}`;
}

/** The toolbar button: hidden when there's nothing to pick from. */
export function syncCommitsButton(): void {
  const btn = $<HTMLButtonElement>('#commitsBtn');
  btn.hidden = !state.commits.length && !state.range;
  btn.textContent = `${rangeLabel()} ▾`;
  btn.classList.toggle('changed', state.range !== null);
  const r = state.range;
  const one = r && r.from === r.to ? state.commits.find((c) => c.sha === r.from) : undefined;
  btn.title = one
    ? `${one.short} ${one.subject}`
    : r
      ? `Only the changes from ${shortSha(r.from)} to ${shortSha(r.to)}`
      : 'Show the changes of one commit, or a few';
}

/** The list in the picker: "All changes", then each commit, the picked ones highlighted. */
export function renderCommitsMenu(): void {
  const at = rangeIndexes();
  const n = state.commits.length;
  const rows = state.commits.map((c, i) => {
    const on = at !== null && i >= at[0] && i <= at[1];
    return `<button class="commit-row${on ? ' on' : ''}" data-commit="${i}" aria-pressed="${on}" title="${esc(c.sha)}">
        <code>${esc(c.short)}</code>
        <span class="subj">${esc(c.subject)}${c.merge ? ' <span class="tag">merge</span>' : ''}</span>
        <span class="by">${esc(c.author)} · ${esc(ago(c.date))}</span>
      </button>`;
  });
  $('#commitList').innerHTML = `
    <button class="commit-row all${state.range ? '' : ' on'}" data-commit="all" aria-pressed="${!state.range}">
      <span class="subj"><b>All changes</b></span>
      <span class="by">${n}${state.commitsTruncated ? '+' : ''} commit${n === 1 ? '' : 's'}</span>
    </button>
    ${rows.join('')}
    ${state.commitsTruncated ? `<p class="fine">Only the newest ${n} commits are listed.</p>` : ''}`;
}
