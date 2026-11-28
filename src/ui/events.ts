// Wiring: toolbar, sidebar, file cards, dialogs and keyboard shortcuts.

import { prepareFile } from '../diff/prepare.ts';
import { loadDiff, redraw, setView, setViewed } from './actions.ts';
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
} from './notes.ts';
import { renderBody, setAllCollapsed, setCollapsed } from './render.ts';
import { runSearch, searchActive, stepMatch } from './search.ts';
import { fileKey, fileOf, isViewed, prefs, savePrefs, saveReview, state, type View, whenSaveFails } from './state.ts';
import { applyFilter } from './tree.ts';

const input = (sel: string): HTMLInputElement => $<HTMLInputElement>(sel);

/** Load whatever is in the Compare / Base boxes, if it changed. */
function onRefChange(): void {
  const base = input('#base').value.trim();
  const head = input('#head').value.trim();
  if (!base || !head || (base === state.base && head === state.head)) return;
  state.base = base;
  state.head = head;
  void loadDiff();
}

function bindToolbar(): void {
  input('#base').addEventListener('change', onRefChange);
  input('#head').addEventListener('change', onRefChange);
  $('#swap').addEventListener('click', () => {
    [input('#base').value, input('#head').value] = [input('#head').value, input('#base').value];
    onRefChange();
  });

  $$('.seg button').forEach((b) => b.addEventListener('click', () => setView(b.dataset['view'] as View)));
  const reloadOn = (sel: string, apply: (el: HTMLInputElement) => void): void =>
    input(sel).addEventListener('change', (e) => {
      apply(e.target as HTMLInputElement);
      savePrefs();
      void loadDiff();
    });
  reloadOn('#ctx', (el) => (prefs.ctx = el.value));
  reloadOn('#mode', (el) => (prefs.mode = el.value === 'tips' ? 'tips' : 'pr'));
  reloadOn('#ws', (el) => (prefs.ws = el.checked));
  $('#collapseAll').addEventListener('click', () => setAllCollapsed(true));
  $('#expandAll').addEventListener('click', () => setAllCollapsed(false));

  const q = input('#q');
  q.addEventListener(
    'input',
    debounce(() => {
      state.search.q = q.value;
      runSearch(true);
    }, 150),
  );
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      stepMatch(e.shiftKey ? -1 : 1);
    }
    if (e.key === 'Escape') {
      q.value = '';
      state.search.q = '';
      runSearch(false);
      q.blur();
    }
  });
  $('#qnext').addEventListener('click', () => stepMatch(1));
  $('#qprev').addEventListener('click', () => stepMatch(-1));
}

function bindSidebar(): void {
  const filter = input('#filter');
  filter.addEventListener(
    'input',
    debounce(() => {
      state.filter = filter.value;
      applyFilter();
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
      onRefChange();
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
        break;
      case 'show-big':
        f.revealed = true;
        renderBody(f);
        markMatches();
        break;
      case 'file-note':
        if (f.collapsed) setCollapsed(f, false);
        openEditor(f, { key: fileKey(f.path), side: 'file', line: 0 });
        break;
      case 'copy-path':
        void navigator.clipboard.writeText(f.path).then(() => toast('Path copied'));
        break;
      case 'save-note':
        saveEditor();
        break;
      case 'cancel-note':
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
    }
  });
  main.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset['act'] === 'viewed') setViewed(fileOf(el), el.checked);
  });
  main.addEventListener('keydown', (e) => {
    if (!inEditor(e.target as Element)) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      saveEditor();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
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
  $('#helpBtn').addEventListener('click', () => $<HTMLDialogElement>('#helpDialog').showModal());
  const saveSummary = debounce(saveReview, 400);
  summary.addEventListener('input', () => {
    state.summary = summary.value;
    saveSummary();
    markdownOut.value = buildMarkdown();
  });
  $('#copyMd').addEventListener('click', () => {
    void navigator.clipboard.writeText(buildMarkdown()).then(() => toast('Markdown copied'));
  });
  $('#downloadMd').addEventListener('click', downloadMarkdown);
  $('#clearNotes').addEventListener('click', () => {
    if (!state.notes.length && !state.summary) return;
    if (!confirm(`Delete all ${state.notes.length} notes and the summary for this comparison?`)) return;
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
    switch (e.key) {
      case 'j':
        stepFile(1);
        break;
      case 'k':
        stepFile(-1);
        break;
      case 'x':
        if (!f) break;
        setViewed(f, !isViewed(f));
        if (isViewed(f)) stepFile(1);
        break;
      case 'o':
        if (f) setCollapsed(f, !f.collapsed);
        break;
      case 'v':
        setView(prefs.view === 'split' ? 'unified' : 'split');
        break;
      case '/':
        input('#q').focus();
        input('#q').select();
        break;
      case 'f':
        input('#filter').focus();
        break;
      case 'N':
        openNotesDialog();
        break;
      case '?':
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
  bindSidebar();
  bindFiles();
  bindDialogs();
  bindKeyboard();
}
