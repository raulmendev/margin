// Things the reader does that touch several parts of the page at once.

import { parsePatch } from '../diff/parse.ts';
import type { ApiError } from '../shared/api.ts';
import { esc } from '../shared/html.ts';
import { $, $$ } from './dom.ts';
import { goToFile, trackCurrent } from './navigation.ts';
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
  state,
  toView,
  type View,
} from './state.ts';
import { renderTree, updateProgress, updateTreeItem } from './tree.ts';
import { track } from './usage.ts';

/** Same branch on both sides (e.g. you're on main): ask which branch to review instead of showing nothing. */
function showBranchPicker(): void {
  // Skip a remote branch when its local copy is already listed (origin/x next to x).
  const all = new Set(state.meta.branches);
  const recent = state.meta.branches
    .filter((b) => b !== state.base && !all.has(b.slice(b.indexOf('/') + 1)))
    .slice(0, 12);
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

export async function loadDiff(): Promise<void> {
  const main = $('#files');
  history.replaceState(null, '', `?${new URLSearchParams({ base: state.base, head: state.head })}`);
  if (state.base === state.head) return showBranchPicker();
  main.innerHTML = '<p class="empty-state">Loading…</p>';
  const params = new URLSearchParams({
    base: state.base,
    head: state.head,
    ctx: prefs.ctx === 'full' ? '100000' : prefs.ctx,
    mode: prefs.mode,
    ws: prefs.ws ? '1' : '0',
  });
  document.title = `Margin · ${state.head} vs ${state.base}`;

  const t0 = performance.now();
  const res = await fetch(`/api/diff?${params}`);
  if (!res.ok) {
    const { error } = (await res.json().catch(() => ({ error: res.statusText }))) as ApiError;
    track('diff-error', { message: error });
    main.innerHTML = `<p class="empty-state">Couldn't compare: ${esc(error)}</p>`;
    state.files = [];
    state.loadedPair = null;
    renderTree();
    updateProgress();
    return;
  }

  // Reloading the same pair (context or whitespace change) keeps what you had collapsed.
  const keepCollapsed =
    state.loadedPair === pairName() ? new Set(state.files.filter((f) => f.collapsed).map((f) => f.path)) : null;
  const files = parsePatch(await res.text());
  await loadReview();
  state.files = files.map((f) => toView(f, keepCollapsed ? keepCollapsed.has(f.path) : isViewed(f) || f.big));
  state.loadedPair = pairName();
  state.current = -1;
  redraw();
  track('diff-loaded', {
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
