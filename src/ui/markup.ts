// Small HTML fragments shared by the file cards, the sidebar and the notes.

import type { DiffFile } from '../diff/types.ts';
import { esc } from '../shared/html.ts';
import type { Note } from './state.ts';

const STATUS_LABEL = { A: 'Added', D: 'Deleted', M: 'Modified', R: 'Renamed' } as const;

export const statusBadge = (f: DiffFile): string =>
  `<span class="status s-${f.status}" title="${STATUS_LABEL[f.status]}">${f.status}</span>`;

export const countsHtml = (add: number, del: number): string =>
  `<span class="counts"><span class="a">+${add}</span><span class="d">−${del}</span></span>`;

export function noteHtml(n: Note): string {
  const where = n.side === 'file' ? 'File note' : `Line ${n.line}${n.side === 'old' ? ' (removed)' : ''}`;
  return `<div class="note" data-note="${n.id}">
    <div class="text">${esc(n.text)}</div>
    <div class="meta">${where} · ${new Date(n.created).toLocaleString()}
      <button data-act="edit-note">Edit</button><button data-act="del-note">Delete</button></div>
  </div>`;
}
