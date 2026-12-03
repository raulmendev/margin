// Usage recording (`margin --record`): what the page sends and what the report reads.
// Events describe what the reader did, never the code itself: paths, counts, settings, and
// search terms, but not diff lines or note text.

export type UsageValue = string | number | boolean | null;

export interface UsageEvent {
  /** Milliseconds since the page session started. */
  t: number;
  type: UsageEventType;
  [field: string]: UsageValue;
}

export type UsageEventType =
  // session and page
  | 'session-start' // at (ISO time), repo, base, head, viewport, view, ctx, mode, ws
  | 'diff-loaded' // base, head, files, add, del, ms, uncommitted (files with uncommitted changes shown)
  | 'refresh' // files, unviewed: the diff was redrawn with what changed on disk
  | 'refresh-click' // pending: the Refresh button (or r) was used, and whether it had changes waiting
  | 'diff-error' // message
  | 'branch-picker' // base
  | 'visibility' // state: visible | hidden
  | 'resize' // viewport
  | 'error' // message, where
  // raw input
  | 'click' // target, area, interactive, x, y, selected (characters of text selected, if the click selected text)
  | 'key' // key, via: shortcut | search
  | 'scroll' // top, height, viewport, file
  | 'copy' // area, chars (how much was copied, never what)
  | 'paste' // target: note-editor | summary | search | filter | branch | other, chars
  | 'active-minute' // a minute with the tab visible and some input in the last two
  // navigation and reading
  | 'file-focus' // path, add, del, collapsed, index, onScreen (files in view at the time)
  | 'refs' // base, head, via: input | swap | picker
  | 'commits' // pick: all | one | range, via: menu | key
  | 'setting' // name, value
  | 'view' // view
  | 'collapse' // path, collapsed, via
  | 'collapse-all' // collapsed
  | 'viewed' // path, viewed, via
  | 'show-big' // path
  | 'expand' // path, gap, dir, lines
  | 'filter' // q, shown
  | 'search' // q, matches
  | 'search-step' // dir, idx, matches
  // notes
  | 'note-open' // side, path, existing
  | 'note-save' // action: add | edit | delete, side, chars
  | 'note-cancel' // side
  | 'note-delete' // side
  | 'note-resolve' // path, side, resolved
  | 'notes-dialog'
  | 'notes-export' // how: copy | download, notes
  | 'notes-clear' // notes
  | 'copy-path' // path
  | 'help'
  | 'report'; // created the usage report from the page

export interface UsageBatch {
  session: string;
  events: UsageEvent[];
}
