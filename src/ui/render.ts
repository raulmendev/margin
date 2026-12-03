// File cards: the header, the diff table (unified or split), and the one function that fills a body.

import { changeBlocks } from '../diff/change-blocks.ts';
import { EXPAND_STEP, type Gap, gapsOf } from '../diff/expand.ts';
import { prepareFile } from '../diff/prepare.ts';
import { hunkScope, type ScopeLine } from '../diff/scope.ts';
import type { DiffFile, Hunk, Line } from '../diff/types.ts';
import { langFor } from '../highlight/languages.ts';
import { highlightLine } from '../highlight/tokenizer.ts';
import { esc } from '../shared/html.ts';
import { $, $$ } from './dom.ts';
import { clearWordRanges, markChangedWords, markMatches } from './highlights.ts';
import { countsHtml, noteHtml, statusBadge } from './markup.ts';
import { type FileView, fileKey, isViewed, notesFor, prefs, state } from './state.ts';
import { applyFilter, renderTree, updateProgress, updateTreeItem } from './tree.ts';

const SHOWN_SIGN = { add: '+', del: '−', ctx: '' } as const;

function noteRows(keys: (string | undefined)[]): string {
  const notes = keys.flatMap((k) => (k ? notesFor(k) : []));
  return notes.length ? `<tr class="note-row"><td colspan="4">${notes.map(noteHtml).join('')}</td></tr>` : '';
}

/** Buttons to show hidden unchanged lines: above the first change (imports), between changes, and below the last. */
function gapRow(gap: Gap, last: boolean): string {
  const button = (dir: string, label: string, title: string): string =>
    `<button data-act="expand" data-gap="${gap.index}" data-dir="${dir}" title="${title}">${label}</button>`;
  let buttons: string;
  if (gap.size !== null && gap.size <= EXPAND_STEP) {
    buttons = button(
      'all',
      `Show ${gap.size} hidden line${gap.size === 1 ? '' : 's'}`,
      'Show the unchanged lines here',
    );
  } else if (gap.index === 0) {
    buttons =
      button('down', `⤒ File start (lines 1–${EXPAND_STEP})`, 'Show the top of the file: imports and declarations') +
      button('up', `▲ ${EXPAND_STEP} more above`, 'Show more lines just above this change') +
      button('all', `All ${gap.size} hidden lines`, 'Show everything above this change');
  } else if (last) {
    buttons =
      button('down', `▼ ${EXPAND_STEP} more below`, 'Show more lines after the last change') +
      button(
        'all',
        gap.size === null ? 'Rest of the file' : `Rest of the file (${gap.size} lines)`,
        'Show the file to the end',
      );
  } else {
    buttons =
      button('down', `▼ ${EXPAND_STEP} below`, 'Show more lines after the change above') +
      button('up', `▲ ${EXPAND_STEP} above`, 'Show more lines before the change below') +
      button('all', `All ${gap.size} hidden lines`, 'Show every unchanged line between these changes');
  }
  return `<tr class="gap"><td colspan="4">${buttons}</td></tr>`;
}

/** Each hunk with its header, preceded by the hidden-lines row before it, plus the row after the last. */
function hunksWithGaps(f: FileView, split: boolean, row: (h: Hunk) => string): string {
  const gaps = new Map(gapsOf(f, f.content?.length).map((g) => [g.index, g]));
  const lang = langFor(f.path);
  let html = '';
  f.hunks.forEach((h, k) => {
    const gap = gaps.get(k);
    if (gap) html += gapRow(gap, false);
    // The blocks the change sits in: the function, loop or condition you'd otherwise scroll up for.
    const scope = f.content ? hunkScope(h, f.content) : [];
    html += hunkRow(h, f.content !== undefined) + scope.map((s) => scopeRow(s, split, lang)).join('') + row(h);
  });
  const end = gaps.get(f.hunks.length);
  return html + (end ? gapRow(end, true) : '');
}

/** Git's guess at the enclosing function (often just the last unindented line) only shows when the file's text isn't known. */
function hunkRow(h: Hunk, scoped: boolean): string {
  const range = h.newLen ? `Lines ${h.newStart}–${h.newStart + h.newLen - 1}` : `Removed at line ${h.oldStart}`;
  const fn = h.fn && !scoped ? ` · <span class="fn">${esc(h.fn)}</span>` : '';
  return `<tr class="hunk"><td colspan="4">${range}${fn}</td></tr>`;
}

/** An enclosing block's opening line, numbered in the new file. Not a diff line: no notes, no search. */
function scopeRow(s: ScopeLine, split: boolean, lang: ReturnType<typeof langFor>): string {
  const code = `<td class="scope-code" colspan="${split ? 3 : 2}">${highlightLine(s.text, [], lang).html}</td>`;
  const num = `<td class="scope-num">${s.num}</td>`;
  return `<tr class="scope" title="Line ${s.num}: the block this change is in">${split ? num : `<td class="scope-num"></td>${num}`}${code}</tr>`;
}

const typeClass = (l: Line): string => (l.t === 'ctx' ? '' : l.t);
const numCell = (l: Line, n: number | undefined): string =>
  `<td class="num ${typeClass(l)}" data-k="${esc(l.key)}" title="Add note">${n ?? ''}</td>`;
const codeCell = (l: Line): string =>
  `<td class="code ${typeClass(l)}" data-id="${l.id}">${l.html ?? esc(l.text)}</td>`;

function unifiedTable(f: FileView): string {
  let html =
    '<table class="diff"><colgroup><col class="num"><col class="num"><col class="sign"><col></colgroup><tbody>';
  html += hunksWithGaps(f, false, (h) => {
    let rows = '';
    for (const l of h.lines) {
      const sign = `<td class="sign ${typeClass(l)}">${SHOWN_SIGN[l.t]}</td>`;
      rows += `<tr>${numCell(l, l.o)}${numCell(l, l.n)}${sign}${codeCell(l)}</tr>${noteRows([l.key])}`;
    }
    return rows;
  });
  return html + '</tbody></table>';
}

function splitTable(f: FileView): string {
  let html = '<table class="diff split"><colgroup><col class="num"><col><col class="num"><col></colgroup><tbody>';
  const side = (l: Line | undefined, n: number | undefined): string =>
    l ? numCell(l, n) + codeCell(l) : '<td class="num blank"></td><td class="code blank"></td>';
  html += hunksWithGaps(f, true, (h) => {
    let rows = '';
    for (const block of changeBlocks(h.lines)) {
      if (block.kind === 'ctx') {
        const l = block.line;
        rows += `<tr>${side(l, l.o)}${side(l, l.n)}</tr>${noteRows([l.key])}`;
        continue;
      }
      const { dels, adds } = block;
      for (let r = 0; r < Math.max(dels.length, adds.length); r++) {
        const [del, add] = [dels[r], adds[r]];
        rows += `<tr>${side(del, del?.o)}${side(add, add?.n)}</tr>${noteRows([del?.key, add?.key])}`;
      }
    }
    return rows;
  });
  return html + '</tbody></table>';
}

function emptyNotice(f: DiffFile): string {
  if (f.binary) return 'Binary file — no text diff.';
  if (f.status === 'R') return `Renamed${f.similarity ? ` (${esc(f.similarity)} similar)` : ''}, content unchanged.`;
  if (f.status === 'A') return 'Empty file added.';
  if (f.status === 'D') return 'Empty file deleted.';
  return 'Only file permissions changed.';
}

const fileNotesHtml = (f: FileView): string =>
  `<div class="file-notes">${notesFor(fileKey(f.path)).map(noteHtml).join('')}</div>`;

function fileBody(f: FileView): string {
  let inner: string;
  if (f.binary || !f.hunks.length) inner = `<p class="notice">${emptyNotice(f)}</p>`;
  // A wholly added or deleted file has nothing to put on one side, so split view would be half blank.
  else if (prefs.view === 'split' && f.status !== 'A' && f.status !== 'D') inner = splitTable(f);
  else inner = unifiedTable(f);
  return fileNotesHtml(f) + inner;
}

function pathHtml(f: DiffFile): string {
  const split = (p: string): string => {
    const i = p.lastIndexOf('/');
    return i < 0
      ? `<b>${esc(p)}</b>`
      : `<span class="dir">${esc(p.slice(0, i + 1))}</span><b>${esc(p.slice(i + 1))}</b>`;
  };
  if (f.status === 'R' && f.oldPath !== f.newPath)
    return `<span class="from">${esc(f.oldPath)}</span> → ${split(f.newPath)}`;
  return split(f.path);
}

function fileShell(f: FileView): string {
  return `<section class="file" id="file-${f.i}" data-i="${f.i}" tabindex="-1">
    <header class="fhead">
      <button class="chev" data-act="toggle" aria-label="Collapse or expand file">▶</button>
      ${statusBadge(f)}
      <span class="fpath" data-act="toggle" title="${esc(f.path)}">${pathHtml(f)}</span>
      ${countsHtml(f.add, f.del)}
      ${state.uncommitted?.has(f.path) ? `<span class="wt" title="Has changes you haven't committed yet">uncommitted</span>` : ''}
      <span class="spacer"></span>
      <button data-act="file-note" title="Add a note about the whole file">Note</button>
      <button data-act="copy-path" title="Copy file path">Copy path</button>
      <label class="viewed-toggle"><input type="checkbox" data-act="viewed" ${isViewed(f) ? 'checked' : ''}> Viewed</label>
    </header>
    <div class="fbody"></div>
  </section>`;
}

/** The single writer of a file's body. */
export function renderBody(f: FileView): void {
  const body = $('.fbody', f.sec);
  clearWordRanges(f);
  f.cells = new Map();
  if (f.big && !f.revealed) {
    // Notes on the whole file still show, and have somewhere to go, while the diff is hidden.
    body.innerHTML = `${fileNotesHtml(f)}<p class="notice">Large diff (${f.add + f.del} changed lines) hidden to keep things fast.<button data-act="show-big">Show it</button></p>`;
    f.rendered = false;
    return;
  }
  prepareFile(f);
  body.innerHTML = fileBody(f);
  f.cells = Map.groupBy($$('td.code[data-id]', body), (td) => td.dataset['id']!);
  f.rendered = true;
  markChangedWords(f);
}

/** Collapse or expand a card; pass refresh = false when the caller re-marks search matches itself. */
export function setCollapsed(f: FileView, collapsed: boolean, refresh = true): void {
  f.collapsed = collapsed;
  f.sec.classList.toggle('collapsed', collapsed);
  $('.chev', f.sec).setAttribute('aria-expanded', String(!collapsed));
  if (!collapsed && !f.rendered) renderBody(f);
  if (refresh) markMatches();
}

export function setAllCollapsed(collapsed: boolean): void {
  for (const f of state.files) {
    if (f.collapsed !== collapsed && (collapsed || !f.big)) setCollapsed(f, collapsed, false);
  }
  markMatches();
}

/** Draw every card and the sidebar. Callers re-run the search afterwards. */
export function renderAll(): void {
  const main = $('#files');
  state.files.forEach(clearWordRanges);
  if (!state.files.length) {
    main.innerHTML = state.range
      ? `<p class="empty-state">No changes in the picked commits${prefs.ws ? ' apart from whitespace' : ''}.</p>`
      : `<p class="empty-state">No differences between <b>${esc(state.head)}</b> and <b>${esc(state.base)}</b>.</p>`;
  } else {
    main.innerHTML = state.files.map(fileShell).join('');
    for (const f of state.files) {
      f.sec = $(`#file-${f.i}`);
      f.rendered = false;
      setCollapsed(f, f.collapsed, false);
    }
  }
  renderTree();
  applyFilter();
  updateProgress();
}

/** After a note change: redraw just this file and keep search marks in step. */
export function rerenderFile(f: FileView): void {
  if (f.collapsed) f.rendered = false;
  else renderBody(f);
  updateTreeItem(f);
  updateProgress();
  markMatches();
}
