// The sidebar: file tree, progress bar and the file filter.

import { esc } from '../shared/html.ts';
import { $, $$ } from './dom.ts';
import { countsHtml, statusBadge } from './markup.ts';
import { type FileView, isViewed, state } from './state.ts';

interface Folder {
  dirs: Map<string, Folder>;
  files: FileView[];
}

function itemInner(f: FileView): string {
  const all = state.notesByPath.get(f.path) ?? [];
  // Only open notes are counted; a file whose notes are all resolved shows none.
  const notes = all.filter((n) => !n.resolved).length;
  const resolved = all.length - notes;
  return `<span class="tcheck">${isViewed(f) ? '✓' : ''}</span>${statusBadge(f)}
    <span class="tname">${esc(f.path.split('/').pop() ?? f.path)}</span>
    ${notes ? `<span class="tnotes" title="${notes} open note(s)${resolved ? `, ${resolved} resolved` : ''}">✎ ${notes}</span>` : ''}
    ${countsHtml(f.add, f.del)}`;
}

export function renderTree(): void {
  // state.files is already in tree order, so folders and files are inserted in display order.
  const root: Folder = { dirs: new Map(), files: [] };
  for (const f of state.files) {
    let node = root;
    for (const part of f.path.split('/').slice(0, -1)) {
      if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] });
      node = node.dirs.get(part)!;
    }
    node.files.push(f);
  }
  const draw = (node: Folder): string => {
    let html = '';
    for (let [name, child] of node.dirs) {
      // Fold chains of single folders into one row: src/app/users/
      while (child.files.length === 0 && child.dirs.size === 1) {
        const [only, next] = [...child.dirs][0]!;
        name += `/${only}`;
        child = next;
      }
      html += `<details open><summary title="${esc(name)}">${esc(name)}/</summary>${draw(child)}</details>`;
    }
    for (const f of node.files) {
      html += `<button class="titem${isViewed(f) ? ' viewed' : ''}" data-i="${f.i}" title="${esc(f.path)}">${itemInner(f)}</button>`;
    }
    return html;
  };
  $('#tree').innerHTML = draw(root);
  for (const item of $$('#tree .titem')) state.files[Number(item.dataset['i'])]!.item = item;
}

export function updateTreeItem(f: FileView): void {
  f.item.classList.toggle('viewed', isViewed(f));
  f.item.innerHTML = itemInner(f);
}

export function updateProgress(): void {
  const total = state.files.length;
  const done = state.files.filter(isViewed).length;
  const add = state.files.reduce((s, f) => s + f.add, 0);
  const del = state.files.reduce((s, f) => s + f.del, 0);
  $('#progressText').textContent = total ? `${done} of ${total} files viewed` : 'No files';
  $('#totals').innerHTML = total ? countsHtml(add, del) : '';
  $('#progressBar').style.width = total ? `${(done / total) * 100}%` : '0';
  const open = state.notes.filter((n) => !n.resolved).length;
  $('#notesCount').textContent = String(open);
  $('#notesBtn').title = `${open} open note${open === 1 ? '' : 's'}, ${state.notes.length - open} resolved`;
}

export function applyFilter(): void {
  const q = state.filter.toLowerCase();
  for (const f of state.files) {
    f.hidden = !!q && !f.path.toLowerCase().includes(q);
    f.item.hidden = f.hidden;
    f.sec.hidden = f.hidden;
  }
}
