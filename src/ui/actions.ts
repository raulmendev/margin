// Things the reader does that touch several parts of the page at once.

import { canExpand } from '../diff/expand.ts';
import { parsePatch } from '../diff/parse.ts';
import type { DiffFile } from '../diff/types.ts';
import type { ApiError, Uncommitted } from '../shared/api.ts';
import { esc } from '../shared/html.ts';
import { fetchCommits, rangeLabel, syncCommitsButton } from './commits.ts';
import { $, $$, toast } from './dom.ts';
import { goToFile, trackCurrent } from './navigation.ts';
import { editorOpen } from './notes.ts';
import { renderAll, setCollapsed } from './render.ts';
import { runSearch } from './search.ts';
import {
  type FileView,
  isViewed,
  loadReview,
  pairName,
  prefs,
  savePrefs,
  saveReview,
  showsUncommitted,
  state,
  toView,
  type View,
} from './state.ts';
import { renderTree, updateProgress, updateTreeItem } from './tree.ts';
import { track } from './usage.ts';

/** Same branch on both sides (e.g. you're on main): ask which branch to review instead of showing nothing. */
function showBranchPicker(): void {
  // Skip a remote branch when its local copy is already listed (origin/x next to x).
  const copies = new Set(state.meta.remoteCopies);
  const recent = state.meta.branches.filter((b) => b !== state.base && !copies.has(b)).slice(0, 12);
  $('#files').innerHTML = `<div class="empty-state picker">
      <p>You're on <b>${esc(state.base)}</b>. Which branch do you want to review?</p>
      <div class="picker-list">${recent.map((b) => `<button data-branch="${esc(b)}">${esc(b)}</button>`).join('')}</div>
      <p class="hint">Or type any branch in <b>Compare</b> above.</p>
    </div>`;
  state.files = [];
  state.loadedPair = null;
  renderTree();
  updateProgress();
  track('branch-picker', { base: state.base });
  $<HTMLInputElement>('#head').focus();
}

/** Which paths have uncommitted changes, if the branch under review is checked out here. */
async function fetchUncommitted(): Promise<Uncommitted> {
  const res = await fetch(`/api/uncommitted?${new URLSearchParams({ head: state.head })}`);
  return res.ok ? ((await res.json()) as Uncommitted) : { paths: null, skipped: [] };
}

/** The new version of a file, one string per line, as the diff on screen sees it; undefined if it can't be read. */
export async function fetchContent(path: string): Promise<string[] | undefined> {
  // With uncommitted changes in the diff, the new side is the file on disk.
  const wt = state.uncommitted ? '1' : '0';
  // With commits picked, the new side is the file as the last of them left it.
  const ref = state.range?.to ?? state.head;
  const res = await fetch(`/api/file?${new URLSearchParams({ ref, path, wt })}`).catch(() => null);
  if (!res?.ok) return undefined;
  const text = await res.text();
  const lines = text.split('\n');
  if (text.endsWith('\n')) lines.pop();
  return lines;
}

/** Past this many files, the rest fetch their text only when you show more lines. */
const MAX_PREFETCH = 300;

/**
 * Every shown file's text, fetched before drawing so each change can show the blocks it sits in
 * (a header appearing later would push the code down while you read).
 */
async function fetchContents(files: DiffFile[]): Promise<Map<string, string[]>> {
  const queue = files.filter((f) => canExpand(f) && !f.big).slice(0, MAX_PREFETCH);
  const out = new Map<string, string[]>();
  const worker = async (): Promise<void> => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const content = await fetchContent(f.path);
      if (content) out.set(f.path, content);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return out;
}

/** A file's diff as text, to tell whether it changed between two loads. */
const signature = (f: DiffFile): string =>
  `${f.status} ${f.oldPath}\n${f.hunks.flatMap((h) => h.lines.map((l) => l.t[0] + l.text)).join('\n')}`;

function showUncommittedTag(): void {
  const n = state.uncommitted?.size ?? 0;
  const tag = $('#wtTag');
  tag.hidden = n === 0;
  tag.title = `Includes ${n} file${n === 1 ? '' : 's'} with changes you haven't committed yet`;
}

/**
 * How a load treats the diff already on screen. `check` is a quiet look after you come back to the
 * tab: it never redraws, it only lights up the Refresh button when the files changed, so the code
 * you're reading doesn't jump. `apply` is that button: it redraws, keeping your place.
 */
type Refresh = 'check' | 'apply' | null;

/** Load the diff for the branches in the toolbar. */
export async function loadDiff({ refresh = null as Refresh } = {}): Promise<void> {
  const seq = ++loadSeq;
  try {
    await load(refresh, () => seq !== loadSeq);
  } catch (e) {
    // Most likely the server was stopped. A quiet check stays quiet; the next one tries again.
    if (seq !== loadSeq || refresh === 'check') return;
    if (refresh === 'apply') return toast("Couldn't refresh. Is margin still running?");
    const message = e instanceof Error ? e.message : String(e);
    track('diff-error', { message });
    showLoadError(`Couldn't load the diff: ${message}. Is margin still running?`);
  } finally {
    if (seq === loadSeq) loading = false;
  }
}

/** Bumped by every load: a load that finds it changed was overtaken by a newer one and stops. */
let loadSeq = 0;
let loading = false;

/** Light up the Refresh button when the files changed since what's on screen. */
function setPending(pending: boolean): void {
  const btn = $('#refreshBtn');
  btn.classList.toggle('pending', pending);
  btn.textContent = pending ? '↻ New changes' : '↻';
  btn.title = pending ? 'Files changed since this diff was loaded: show them (r)' : 'Reload the diff (r)';
}

/** The Refresh button: show what changed, keeping your place. */
export function applyRefresh(): void {
  // Redrawing would throw away a note you're typing.
  if (editorOpen()) return toast('Save or cancel your note first, then refresh');
  track('refresh-click', { pending: $('#refreshBtn').classList.contains('pending') });
  void loadDiff({ refresh: 'apply' });
}

function showLoadError(message: string): void {
  $('#files').innerHTML = `<p class="empty-state">${esc(message)}</p>`;
  state.files = [];
  state.loadedPair = null;
  state.shown = '';
  setPending(false);
  renderTree();
  updateProgress();
}

async function load(refresh: Refresh, stale: () => boolean): Promise<void> {
  loading = true;
  const main = $('#files');
  const range = state.range;
  const query = new URLSearchParams({ base: state.base, head: state.head, ...(range ?? {}) });
  if (state.showsUncommittedFromUrl !== null) query.set('uncommitted', state.showsUncommittedFromUrl ? '1' : '0');
  history.replaceState(null, '', `?${query}`);
  // Picked commits are history: uncommitted changes aren't part of them.
  const [{ paths, skipped }, commits] = await Promise.all([
    showsUncommitted() && !range ? fetchUncommitted() : { paths: null, skipped: [] },
    fetchCommits(state.base, state.head),
  ]);
  if (stale()) return;
  state.commits = commits.commits;
  state.commitsTruncated = commits.truncated;
  syncCommitsButton();
  state.checkedOut = paths !== null;
  const uncommitted = paths?.length ? new Set(paths) : null;
  // On main with nothing uncommitted there's nothing to show: ask which branch to review.
  if (state.base === state.head && !uncommitted && !range) {
    if (refresh === 'check') return state.loadedPair ? setPending(true) : undefined;
    state.uncommitted = null;
    state.shown = '';
    setPending(false);
    showUncommittedTag();
    return refresh && !state.loadedPair ? undefined : showBranchPicker();
  }
  const params = new URLSearchParams({
    base: state.base,
    head: state.head,
    ctx: prefs.ctx === 'full' ? '100000' : prefs.ctx,
    mode: prefs.mode,
    ws: prefs.ws ? '1' : '0',
    wt: uncommitted ? '1' : '0',
    ...(range ?? {}),
  });
  document.title = range ? `Margin · ${rangeLabel()} on ${state.head}` : `Margin · ${state.head} vs ${state.base}`;

  const t0 = performance.now();
  if (!refresh) main.innerHTML = '<p class="empty-state">Loading…</p>';
  const res = await fetch(`/api/diff?${params}`);
  const patch = res.ok ? await res.text() : '';
  if (stale()) return;
  const shown = `${params}\n${[...(uncommitted ?? [])].join('\0')}\n${patch}`;
  if (refresh && (shown === state.shown || !res.ok)) {
    if (refresh === 'apply') {
      setPending(false);
      toast(res.ok ? 'Already up to date' : "Couldn't refresh");
    }
    return;
  }
  // Never redraw on its own: the code would jump while you read it. The Refresh button shows it.
  if (refresh === 'check') return setPending(true);
  // Redrawing would throw away a note you're typing.
  if (editorOpen()) return;
  const shownBefore = state.shown;
  state.shown = shown;
  setPending(false);
  state.uncommitted = uncommitted;
  showUncommittedTag();
  if (!res.ok) {
    const { error } = (await res.json().catch(() => ({ error: res.statusText }))) as ApiError;
    track('diff-error', { message: error });
    return showLoadError(`Couldn't compare: ${error}`);
  }
  if (skipped.length && !refresh)
    toast(
      `Left out ${skipped.length} new file${skipped.length === 1 ? '' : 's'} over 1 MB or past the first 300: ${skipped.slice(0, 3).join(', ')}${skipped.length > 3 ? '…' : ''}`,
    );

  const files = parsePatch(patch);
  const sigs = new Map(files.map((f) => [f.path, signature(f)]));
  const [contents] = await Promise.all([fetchContents(files), refresh ? undefined : loadReview()]);
  if (stale()) return;
  // A note opened while the files loaded would be thrown away: leave the changes waiting instead.
  if (refresh && editorOpen()) {
    state.shown = shownBefore;
    return setPending(true);
  }
  // Reloading the same pair (context or whitespace change) keeps what you had collapsed.
  const keepCollapsed =
    state.loadedPair === pairName() ? new Set(state.files.filter((f) => f.collapsed).map((f) => f.path)) : null;
  // A refresh keeps your place: the file at the top of the screen, and how far into it you were.
  const anchor = refresh ? state.files[state.current] : undefined;
  const offset = anchor ? main.scrollTop - anchor.sec.offsetTop : 0;
  // A file you marked viewed that changed since is back to unviewed, like on GitHub.
  const changed = refresh
    ? files.filter(
        (f) => state.viewed.has(f.path) && state.sigs.has(f.path) && state.sigs.get(f.path) !== sigs.get(f.path),
      )
    : [];
  for (const f of changed) state.viewed.delete(f.path);
  if (changed.length) saveReview();
  state.sigs = sigs;
  state.files = files.map((f) => {
    const view = toView(f, keepCollapsed ? keepCollapsed.has(f.path) && !changed.includes(f) : isViewed(f) || f.big);
    view.content = contents.get(f.path);
    return view;
  });
  state.loadedPair = pairName();
  state.current = -1;
  redraw();
  const back = anchor && state.files.find((f) => f.path === anchor.path);
  if (back) main.scrollTo({ top: back.sec.offsetTop + offset, behavior: 'instant' });
  if (changed.length)
    toast(
      `${changed.length} file${changed.length === 1 ? '' : 's'} changed since you viewed ${changed.length === 1 ? 'it' : 'them'}`,
    );
  if (refresh) track('refresh', { files: files.length, unviewed: changed.length });
  track('diff-loaded', {
    uncommitted: uncommitted?.size ?? 0,
    base: state.base,
    head: state.head,
    files: files.length,
    add: files.reduce((s, f) => s + f.add, 0),
    del: files.reduce((s, f) => s + f.del, 0),
    ms: Math.round(performance.now() - t0),
  });
  trackCurrent();
}

/** Redraw every card, keeping the search in step. */
export function redraw(): void {
  renderAll();
  runSearch(false);
}

/** Reflect settings in the View menu, and flag the View button when anything differs from the defaults. */
export function syncViewButtons(): void {
  $$('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset['view'] === prefs.view)));
  const changed = [
    prefs.view === 'split' && 'split view',
    prefs.ctx !== '3' && (prefs.ctx === 'full' ? 'full files' : `${prefs.ctx} lines of context`),
    prefs.mode === 'tips' && 'comparing branch tips',
    prefs.ws && 'whitespace hidden',
    !showsUncommitted() && 'uncommitted changes left out',
  ].filter(Boolean);
  const btn = $('#viewBtn');
  btn.classList.toggle('changed', changed.length > 0);
  btn.title = changed.length ? `Changed: ${changed.join(', ')}` : 'Layout, context, whitespace and more';
}

export function setView(view: View): void {
  prefs.view = view;
  track('view', { view });
  savePrefs();
  syncViewButtons();
  const current = state.files[state.current];
  redraw();
  if (current) goToFile(current);
}

export function setViewed(f: FileView, viewed: boolean, via: 'checkbox' | 'x'): void {
  track('viewed', { path: f.path, viewed, via });
  if (viewed) state.viewed.add(f.path);
  else state.viewed.delete(f.path);
  saveReview();
  $<HTMLInputElement>('input[data-act="viewed"]', f.sec).checked = viewed;
  setCollapsed(f, viewed);
  updateTreeItem(f);
  updateProgress();
  // Keep your place: the collapsed header stays at the top with the next file right under it.
  if (viewed) goToFile(f);
}

/**
 * Your files or the branches may have changed: edits on disk, or new commits from another checkout,
 * a worktree or a fetch. Only flags it, never redraws. Nothing to compare against until a diff is on screen.
 */
export function refreshIfChanged(): void {
  if (loading || !state.loadedPair) return;
  void loadDiff({ refresh: 'check' });
}
