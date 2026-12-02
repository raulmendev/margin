// Notes on lines and files: the inline editor, saving, deleting, and the Markdown export.

import { snippetFor } from '../diff/prepare.ts';
import { treeOrder } from '../diff/parse.ts';
import { commitSpan, rangeLabel } from './commits.ts';
import { $ } from './dom.ts';
import { rerenderFile } from './render.ts';
import { type FileView, type Note, type NoteTarget, notesFor, saveReview, state } from './state.ts';
import { track } from './usage.ts';

/** An open editor and what it is for. */
interface Editor {
  el: HTMLElement;
  file: FileView;
  target: NoteTarget;
  note: Note | null;
  /** The note being edited, hidden while its editor is open. */
  hiddenNote: HTMLElement | null;
}

let editor: Editor | null = null;

export const editorOpen = (): boolean => editor !== null;

/** Open an editor for a new note on `target`, or for editing `existing`. */
export function openEditor(file: FileView, target: NoteTarget, existing: Note | null = null): void {
  closeEditor();
  const el = document.createElement('div');
  el.className = 'note-editor';
  const again = !existing && notesFor(target.key).length > 0;
  el.innerHTML = `<textarea placeholder="${again ? 'Add another note on this line…' : 'Write a note… (⌘+Enter to save, Esc to cancel)'}"></textarea>
    <div class="row"><small>${target.side === 'file' ? 'Note on the whole file' : `Note on line ${target.line}`}</small>
    <button data-act="cancel-note">Cancel</button><button class="primary" data-act="save-note">Save note</button></div>`;
  const textarea = $<HTMLTextAreaElement>('textarea', el);
  textarea.value = existing?.text ?? '';

  let hiddenNote: HTMLElement | null = null;
  if (existing) {
    // Hide the note while it is edited; cancelling just shows it again.
    hiddenNote = $(`.note[data-note="${existing.id}"]`, file.sec);
    hiddenNote.hidden = true;
    hiddenNote.after(el);
  } else if (target.side === 'file') {
    $('.file-notes', file.sec).append(el);
  } else {
    let row = $(`td.num[data-k="${CSS.escape(target.key)}"]`, file.sec).closest('tr')!;
    while (row.nextElementSibling?.classList.contains('note-row')) row = row.nextElementSibling as HTMLTableRowElement;
    const tr = document.createElement('tr');
    tr.className = 'note-row editing';
    tr.innerHTML = '<td colspan="4"></td>';
    tr.firstElementChild!.append(el);
    row.after(tr);
  }
  editor = { el, file, target, note: existing, hiddenNote };
  track('note-open', { side: target.side, path: file.path, existing: !!existing });
  textarea.focus();
}

export function closeEditor(): void {
  if (!editor) return;
  if (editor.hiddenNote) editor.hiddenNote.hidden = false;
  (editor.el.closest('tr.editing') ?? editor.el).remove();
  editor = null;
}

export function saveEditor(): void {
  if (!editor) return;
  const { el, file, target, note } = editor;
  const text = $<HTMLTextAreaElement>('textarea', el).value.trim();
  track('note-save', { action: note ? (text ? 'edit' : 'delete') : 'add', side: target.side, chars: text.length });
  if (note) {
    if (text) note.text = text;
    else state.notes = state.notes.filter((n) => n !== note);
  } else if (text) {
    state.notes.push({
      id: crypto.randomUUID(),
      ...target,
      path: file.path,
      snippet: target.side === 'file' ? '' : snippetFor(file, target.key),
      text,
      created: Date.now(),
    });
  }
  editor = null;
  saveReview();
  rerenderFile(file);
}

export function deleteNote(file: FileView, id: string): void {
  if (!confirm('Delete this note?')) return;
  track('note-delete', { path: file.path });
  state.notes = state.notes.filter((n) => n.id !== id);
  saveReview();
  rerenderFile(file);
}

/** Mark a note resolved, or open it again. */
export function setResolved(file: FileView, id: string, resolved: boolean): void {
  const note = state.notes.find((n) => n.id === id);
  if (!note) return;
  track('note-resolve', { path: file.path, side: note.side, resolved });
  if (resolved) note.resolved = Date.now();
  else delete note.resolved;
  saveReview();
  rerenderFile(file);
}

export function buildMarkdown(): string {
  const summary = state.summary.trim();
  const out = [
    state.range
      ? `# Review notes: ${rangeLabel().toLowerCase()} on \`${state.head}\` (${commitSpan()})`
      : `# Review notes: \`${state.head}\` vs \`${state.base}\``,
    '',
    `_${state.meta.repo} · ${new Date().toLocaleDateString()}_`,
    '',
  ];
  if (summary) out.push('## Summary', '', summary, '');
  // Resolved notes are settled: whoever reads this only needs what's still open.
  const open = state.notes.filter((n) => !n.resolved);
  const resolved = state.notes.length - open.length;
  for (const [path, list] of [...Map.groupBy(open, (n) => n.path)].sort(([a], [b]) => treeOrder(a, b))) {
    out.push(`## \`${path}\``, '');
    const notes = list.toSorted((a, b) => a.line - b.line || a.created - b.created);
    for (const n of notes) {
      if (n.side === 'file') {
        out.push(n.text, '');
        continue;
      }
      out.push(`**Line ${n.line}${n.side === 'old' ? ' (removed line)' : ''}**`, '');
      if (n.snippet) out.push('```diff', n.snippet, '```', '');
      out.push(n.text, '');
    }
  }
  if (resolved) out.push(`_${resolved} resolved note${resolved === 1 ? '' : 's'} left out._`);
  if (!state.notes.length && !summary) out.push('_No notes yet. Click a line number in the diff to add one._');
  return out.join('\n').trimEnd() + '\n';
}

export function openNotesDialog(): void {
  track('notes-dialog');
  closeEditor();
  $<HTMLTextAreaElement>('#summary').value = state.summary;
  $<HTMLTextAreaElement>('#mdOut').value = buildMarkdown();
  $<HTMLDialogElement>('#notesDialog').showModal();
}

export function downloadMarkdown(): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([buildMarkdown()], { type: 'text/markdown' }));
  a.download = `review-${state.head.replace(/[^\w.-]+/g, '-')}.md`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Whether an element is inside the open note editor (for its keyboard shortcuts). */
export const inEditor = (el: Element): boolean => !!editor && editor.el.contains(el);
