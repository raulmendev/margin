// File cards: the header, the diff table (unified or split), and the one function that fills a body.

import { changeBlocks } from '../diff/change-blocks.ts';
import { prepareFile } from '../diff/prepare.ts';
import type { DiffFile, Hunk, Line } from '../diff/types.ts';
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

function hunkRow(h: Hunk): string {
  const range = h.newLen ? `Lines ${h.newStart}–${h.newStart + h.newLen - 1}` : `Removed at line ${h.oldStart}`;
  return `<tr class="hunk"><td colspan="4">${range}${h.fn ? ` · <span class="fn">${esc(h.fn)}</span>` : ''}</td></tr>`;
}

const typeClass = (l: Line): string => (l.t === 'ctx' ? '' : l.t);
const numCell = (l: Line, n: number | undefined): string =>
  `<td class="num ${typeClass(l)}" data-k="${esc(l.key)}" title="Add note">${n ?? ''}</td>`;
const codeCell = (l: Line): string =>
  `<td class="code ${typeClass(l)}" data-id="${l.id}">${l.html ?? esc(l.text)}</td>`;

function unifiedTable(f: DiffFile): string {
  let html =
    '<table class="diff"><colgroup><col class="num"><col class="num"><col class="sign"><col></colgroup><tbody>';
  for (const h of f.hunks) {
    html += hunkRow(h);
    for (const l of h.lines) {
      const sign = `<td class="sign ${typeClass(l)}">${SHOWN_SIGN[l.t]}</td>`;
      html += `<tr>${numCell(l, l.o)}${numCell(l, l.n)}${sign}${codeCell(l)}</tr>${noteRows([l.key])}`;
    }
  }
  return html + '</tbody></table>';
}

function splitTable(f: DiffFile): string {
  let html = '<table class="diff split"><colgroup><col class="num"><col><col class="num"><col></colgroup><tbody>';
  const side = (l: Line | undefined, n: number | undefined): string =>
    l ? numCell(l, n) + codeCell(l) : '<td class="num blank"></td><td class="code blank"></td>';
  for (const h of f.hunks) {
    html += hunkRow(h);
    for (const block of changeBlocks(h.lines)) {
      if (block.kind === 'ctx') {
        const l = block.line;
        html += `<tr>${side(l, l.o)}${side(l, l.n)}</tr>${noteRows([l.key])}`;
        continue;
      }
      const { dels, adds } = block;
      for (let r = 0; r < Math.max(dels.length, adds.length); r++) {
        const [del, add] = [dels[r], adds[r]];
        html += `<tr>${side(del, del?.o)}${side(add, add?.n)}</tr>${noteRows([del?.key, add?.key])}`;
      }
    }
  }
  return html + '</tbody></table>';
}

function emptyNotice(f: DiffFile): string {
  if (f.binary) return 'Binary file — no text diff.';
  if (f.status === 'R') return `Renamed${f.similarity ? ` (${esc(f.similarity)} similar)` : ''}, content unchanged.`;
  if (f.status === 'A') return 'Empty file added.';
  if (f.status === 'D') return 'Empty file deleted.';
  return 'Only file permissions changed.';
}

function fileBody(f: DiffFile): string {
  const fileNotes = notesFor(fileKey(f.path)).map(noteHtml).join('');
  let inner: string;
  if (f.binary || !f.hunks.length) inner = `<p class="notice">${emptyNotice(f)}</p>`;
  // A wholly added or deleted file has nothing to put on one side, so split view would be half blank.
  else if (prefs.view === 'split' && f.status !== 'A' && f.status !== 'D') inner = splitTable(f);
  else inner = unifiedTable(f);
  return `<div class="file-notes">${fileNotes}</div>${inner}`;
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
    body.innerHTML = `<p class="notice">Large diff (${f.add + f.del} changed lines) hidden to keep things fast.<button data-act="show-big">Show it</button></p>`;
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
    main.innerHTML = `<p class="empty-state">No differences between <b>${esc(state.head)}</b> and <b>${esc(state.base)}</b>.</p>`;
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
