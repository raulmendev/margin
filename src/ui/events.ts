// Wiring: toolbar, sidebar, file cards, dialogs and keyboard shortcuts.

import { type ExpandDirection, expandGap } from '../diff/expand.ts';
import { prepareFile } from '../diff/prepare.ts';
import type { CommitRange } from '../shared/api.ts';
import { applyRefresh, loadDiff, redraw, refreshIfChanged, setView, setViewed, syncViewButtons } from './actions.ts';
import { rangeIndexes, rangeOf, renderCommitsMenu, syncCommitsButton } from './commits.ts';
import { $, $$, debounce, toast } from './dom.ts';
import { markMatches } from './highlights.ts';
import { goToFile, stepFile, trackCurrent } from './navigation.ts';
import {
  buildMarkdown,
  closeEditor,
  deleteNote,
  downloadMarkdown,
  inEditor,
  openEditor,
  openNotesDialog,
  saveEditor,
  setResolved,
} from './notes.ts';
import { renderBody, setAllCollapsed, setCollapsed } from './render.ts';
import { runSearch, searchActive, stepMatch } from './search.ts';
import {
  type FileView,
  fileKey,
  fileOf,
  isViewed,
  prefs,
  savePrefs,
  saveReview,
  state,
  type View,
  whenSaveFails,
} from './state.ts';
import { applyFilter } from './tree.ts';
import { setCounting, track } from './usage.ts';

const input = (sel: string): HTMLInputElement => $<HTMLInputElement>(sel);
/** How often an open tab looks for files changed on disk. */
const CHECK_MS = 5000;

/** Load whatever is in the Compare / Base boxes, if it changed. */
function onRefChange(via: 'input' | 'swap' | 'picker'): void {
  const base = input('#base').value.trim();
  const head = input('#head').value.trim();
  if (!base || !head || (base === state.base && head === state.head)) return;
  state.base = base;
  state.head = head;
  // Commits picked on another branch don't belong to this one.
  state.range = null;
  anchor = -1;
  track('refs', { base, head, via });
  void loadDiff();
}

/** Where a Shift-click range starts: the last commit picked with a plain click. */
let anchor = -1;

function pickCommits(range: CommitRange | null, via: 'menu' | 'key'): void {
  const same = range?.from === state.range?.from && range?.to === state.range?.to;
  $('#commitsMenu').hidePopover();
  if (same) return;
  state.range = range;
  syncCommitsButton();
  track('commits', { pick: !range ? 'all' : range.from === range.to ? 'one' : 'range', via });
  void loadDiff();
}

/** `]` the next commit, `[` the previous; past either end, back to all changes. */
function stepCommit(dir: 1 | -1): void {
  const n = state.commits.length;
  if (!n) return;
  const at = rangeIndexes();
  const i = at ? (dir === 1 ? at[1] + 1 : at[0] - 1) : dir === 1 ? 0 : n - 1;
  anchor = i;
  pickCommits(i < 0 || i >= n ? null : rangeOf(i, i), 'key');
}

function bindCommits(): void {
  $('#commitsMenu').addEventListener('beforetoggle', (e) => {
    if ((e as ToggleEvent).newState === 'open') renderCommitsMenu();
  });
  $('#commitList').addEventListener('click', (e) => {
    const picked = (e.target as Element).closest<HTMLElement>('[data-commit]')?.dataset['commit'];
    if (picked === undefined) return;
    if (picked === 'all') {
      anchor = -1;
      return pickCommits(null, 'menu');
    }
    const i = Number(picked);
    const from = e.shiftKey ? (anchor >= 0 ? anchor : (rangeIndexes()?.[0] ?? i)) : i;
    if (!e.shiftKey) anchor = i;
    pickCommits(rangeOf(from, i), 'menu');
  });
}

function bindToolbar(): void {
  input('#base').addEventListener('change', () => onRefChange('input'));
  input('#head').addEventListener('change', () => onRefChange('input'));
  $('#swap').addEventListener('click', () => {
    [input('#base').value, input('#head').value] = [input('#head').value, input('#base').value];
    onRefChange('swap');
  });

  $$('.seg button').forEach((b) => b.addEventListener('click', () => setView(b.dataset['view'] as View)));
  const reloadOn = (sel: string, apply: (el: HTMLInputElement) => void): void =>
    input(sel).addEventListener('change', (e) => {
      const el = e.target as HTMLInputElement;
      apply(el);
      track('setting', { name: sel.slice(1), value: el.type === 'checkbox' ? el.checked : el.value });
      savePrefs();
      syncViewButtons();
      void loadDiff();
    });
  reloadOn('#ctx', (el) => (prefs.ctx = el.value));
  reloadOn('#mode', (el) => (prefs.mode = el.value === 'tips' ? 'tips' : 'pr'));
  reloadOn('#ws', (el) => (prefs.ws = el.checked));
  reloadOn('#wt', (el) => (prefs.uncommitted = el.checked));
  input('#stats').addEventListener('change', (e) => setCounting((e.target as HTMLInputElement).checked));
  $('#refreshBtn').addEventListener('click', applyRefresh);
  // Back from your editor: notice whatever you changed meanwhile, and offer it on the Refresh button.
  window.addEventListener('focus', refreshIfChanged);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshIfChanged();
  });
  // And while you read: a check never redraws, it only lights up the Refresh button.
  setInterval(() => {
    if (document.visibilityState === 'visible') refreshIfChanged();
  }, CHECK_MS);
  $('#collapseAll').addEventListener('click', () => {
    track('collapse-all', { collapsed: true });
    setAllCollapsed(true);
  });
  $('#expandAll').addEventListener('click', () => {
    track('collapse-all', { collapsed: false });
    setAllCollapsed(false);
  });

  const q = input('#q');
  q.addEventListener(
    'input',
    debounce(() => {
      state.search.q = q.value;
      runSearch(true);
      if (searchActive()) track('search', { q: q.value, matches: state.search.matches.length });
    }, 150),
  );
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      track('key', { key: e.shiftKey ? 'Shift+Enter' : 'Enter', via: 'search' });
      stepSearch(e.shiftKey ? -1 : 1);
    }
    if (e.key === 'Escape') {
      q.value = '';
      state.search.q = '';
      runSearch(false);
      q.blur();
    }
  });
  $('#qnext').addEventListener('click', () => stepSearch(1));
  $('#qprev').addEventListener('click', () => stepSearch(-1));
}

function stepSearch(dir: 1 | -1): void {
  stepMatch(dir);
  track('search-step', { dir, idx: state.search.idx, matches: state.search.matches.length });
}

function bindSidebar(): void {
  const filter = input('#filter');
  filter.addEventListener(
    'input',
    debounce(() => {
      state.filter = filter.value;
      applyFilter();
      track('filter', { q: filter.value, shown: state.files.filter((f) => !f.hidden).length });
      if (searchActive()) runSearch(false);
      trackCurrent();
    }, 120),
  );
  $('#tree').addEventListener('click', (e) => {
    const item = (e.target as Element).closest<HTMLElement>('.titem');
    if (!item) return;
    const f = state.files[Number(item.dataset['i'])]!;
    if (f.collapsed && !isViewed(f)) setCollapsed(f, false);
    goToFile(f);
  });
}

/** Reveal hidden unchanged lines in a file, fetching its full text the first time. */
async function showMore(f: FileView, gap: number, dir: ExpandDirection): Promise<void> {
  if (!f.content) {
    // With uncommitted changes in the diff, the new side is the file on disk.
    const wt = state.uncommitted ? '1' : '0';
    // With commits picked, the new side is the file as the last of them left it.
    const ref = state.range?.to ?? state.head;
    const res = await fetch(`/api/file?${new URLSearchParams({ ref, path: f.path, wt })}`);
    if (!res.ok) return toast("Couldn't load the file to show more lines");
    const text = await res.text();
    f.content = text.split('\n');
    if (text.endsWith('\n')) f.content.pop();
  }
  const before = f.hunks.reduce((n, h) => n + h.lines.length, 0);
  expandGap(f, gap, dir, f.content);
  track('expand', { path: f.path, gap, dir, lines: f.hunks.reduce((n, h) => n + h.lines.length, 0) - before });
  renderBody(f);
  // Lines were re-numbered, so search matches point at old line objects: find them again.
  if (searchActive()) runSearch(false);
  else markMatches();
}

function bindFiles(): void {
  const main = $('#files');
  let ticking = false;
  main.addEventListener(
    'scroll',
    () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        trackCurrent();
      });
    },
    { passive: true },
  );

  main.addEventListener('click', (e) => {
    const target = e.target as Element;
    const picked = target.closest<HTMLElement>('[data-branch]')?.dataset['branch'];
    if (picked) {
      input('#head').value = picked;
      onRefChange('picker');
      return;
    }
    if (!target.closest('.file')) return;
    const f = fileOf(target);
    const num = target.closest<HTMLElement>('td.num[data-k]');
    if (num) {
      prepareFile(f);
      const at = f.lineAt!.get(num.dataset['k']!)!;
      const l = at.hunk.lines[at.index]!;
      openEditor(f, { key: l.key, side: l.side, line: l.num });
      return;
    }
    const noteId = target.closest<HTMLElement>('.note')?.dataset['note'];
    switch (target.closest<HTMLElement>('[data-act]')?.dataset['act']) {
      case 'toggle':
        setCollapsed(f, !f.collapsed);
        track('collapse', { path: f.path, collapsed: f.collapsed, via: 'click' });
        break;
      case 'expand': {
        const btn = target.closest<HTMLElement>('[data-act="expand"]')!;
        void showMore(f, Number(btn.dataset['gap']), btn.dataset['dir'] as ExpandDirection);
        break;
      }
      case 'show-big':
        track('show-big', { path: f.path });
        f.revealed = true;
        renderBody(f);
        markMatches();
        break;
      case 'file-note':
        if (f.collapsed) setCollapsed(f, false);
        openEditor(f, { key: fileKey(f.path), side: 'file', line: 0 });
        break;
      case 'copy-path':
        track('copy-path', { path: f.path });
        void navigator.clipboard.writeText(f.path).then(() => toast('Path copied'));
        break;
      case 'save-note':
        saveEditor();
        break;
      case 'cancel-note':
        track('note-cancel', { via: 'click' });
        closeEditor();
        break;
      case 'edit-note': {
        const note = state.notes.find((n) => n.id === noteId);
        if (note) openEditor(f, note, note);
        break;
      }
      case 'del-note':
        if (noteId) deleteNote(f, noteId);
        break;
      case 'resolve-note':
      case 'unresolve-note':
        if (noteId)
          setResolved(f, noteId, target.closest<HTMLElement>('[data-act]')!.dataset['act'] === 'resolve-note');
        break;
    }
  });
  main.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset['act'] === 'viewed') setViewed(fileOf(el), el.checked, 'checkbox');
  });
  main.addEventListener('keydown', (e) => {
    if (!inEditor(e.target as Element)) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      saveEditor();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      track('note-cancel', { via: 'Escape' });
      closeEditor();
    }
  });
}

function bindDialogs(): void {
  for (const dialog of $$<HTMLDialogElement>('dialog')) {
    $('[data-close]', dialog).addEventListener('click', () => dialog.close());
    // closedby="any" handles clicks on the backdrop where supported; this covers Safari.
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      dialog.addEventListener('click', (e) => {
        if (e.target !== dialog) return;
        const r = dialog.getBoundingClientRect();
        const inside = r.top <= e.clientY && e.clientY <= r.bottom && r.left <= e.clientX && e.clientX <= r.right;
        if (!inside) dialog.close();
      });
    }
  }
  const markdownOut = $<HTMLTextAreaElement>('#mdOut');
  const summary = $<HTMLTextAreaElement>('#summary');
  $('#notesBtn').addEventListener('click', openNotesDialog);
  $('#helpBtn').addEventListener('click', () => {
    track('help');
    $<HTMLDialogElement>('#helpDialog').showModal();
  });
  const saveSummary = debounce(saveReview, 400);
  summary.addEventListener('input', () => {
    state.summary = summary.value;
    saveSummary();
    markdownOut.value = buildMarkdown();
  });
  $('#copyMd').addEventListener('click', () => {
    track('notes-export', { how: 'copy', notes: state.notes.length });
    void navigator.clipboard.writeText(buildMarkdown()).then(() => toast('Markdown copied'));
  });
  $('#downloadMd').addEventListener('click', () => {
    track('notes-export', { how: 'download', notes: state.notes.length });
    downloadMarkdown();
  });
  $('#clearNotes').addEventListener('click', () => {
    if (!state.notes.length && !state.summary) return;
    if (!confirm(`Delete all ${state.notes.length} notes and the summary for this comparison?`)) return;
    track('notes-clear', { notes: state.notes.length });
    state.notes = [];
    state.summary = '';
    saveReview();
    summary.value = '';
    markdownOut.value = buildMarkdown();
    redraw();
  });
}

function bindKeyboard(): void {
  document.addEventListener('keydown', (e) => {
    const typing = e.target instanceof Element && e.target.closest('input, textarea, select');
    if (typing || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
    const f = state.files[state.current];
    if ('jkxov/fN?c[]r'.includes(e.key)) track('key', { key: e.key, via: 'shortcut' });
    switch (e.key) {
      case 'j':
        stepFile(1);
        break;
      case 'k':
        stepFile(-1);
        break;
      case 'x':
        if (!f) break;
        setViewed(f, !isViewed(f), 'x');
        if (isViewed(f)) stepFile(1);
        break;
      case 'o':
        if (!f) break;
        setCollapsed(f, !f.collapsed);
        track('collapse', { path: f.path, collapsed: f.collapsed, via: 'o' });
        break;
      case 'v':
        setView(prefs.view === 'split' ? 'unified' : 'split');
        break;
      case 'c':
        if (!$('#commitsBtn').hidden) $('#commitsMenu').showPopover();
        break;
      case ']':
        stepCommit(1);
        break;
      case '[':
        stepCommit(-1);
        break;
      case '/':
        input('#q').focus();
        input('#q').select();
        break;
      case 'f':
        input('#filter').focus();
        break;
      case 'r':
        applyRefresh();
        break;
      case 'N':
        openNotesDialog();
        break;
      case '?':
        track('help');
        $<HTMLDialogElement>('#helpDialog').showModal();
        break;
      default:
        return;
    }
    e.preventDefault();
  });
}

export function bindEvents(): void {
  whenSaveFails(() => toast("Couldn't save notes — is margin still running?"));
  bindToolbar();
  bindCommits();
  bindSidebar();
  bindFiles();
  bindDialogs();
  bindKeyboard();
}
