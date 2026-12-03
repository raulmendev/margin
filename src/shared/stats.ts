// Everyday usage stats: on by default, off with `margin analytics off`.
//
// Unlike --record, these are only counters with fixed names: which features were used and how
// often, never what was on screen. Every name is built from an allowlist here, so a repo, branch,
// file path, search term, code or note text can't end up in one. The server checks every name
// again with `isStatKey` before saving it.

import type { UsageEvent } from './usage.ts';

export type Counts = Record<string, number>;

/** POST /api/stats: counters the page gathered since its last send. */
export interface StatsBatch {
  counts: Counts;
}

/** Click areas, as `describe()` in the page names them. */
const AREAS = [
  'toolbar',
  'sidebar',
  'file-header',
  'note-editor',
  'note',
  'file-body',
  'dialog',
  'branch-picker',
  'page',
] as const;
const PASTE_TARGETS = ['note-editor', 'summary', 'search', 'filter', 'branch', 'other'] as const;
const SHORTCUTS = ['j', 'k', 'x', 'o', 'v', '/', 'f', 'N', '?', 'c', '[', ']', 'r', 'Enter', 'Shift+Enter'] as const;
const SETTINGS: Record<string, readonly string[]> = {
  ctx: ['3', '10', 'full'],
  mode: ['pr', 'tips'],
  ws: ['true', 'false'],
  wt: ['true', 'false'],
};

const one = (list: readonly string[], value: unknown): string | null =>
  typeof value === 'string' && list.includes(value) ? value : null;
const num = (value: unknown): number => (typeof value === 'number' && value > 0 ? Math.round(value) : 0);

/** Every counter name, except click targets (checked by pattern below). */
export const STAT_KEYS: ReadonlySet<string> = new Set([
  'sessions',
  'minutes.active',
  'diffs.loaded',
  'diffs.files',
  'diffs.with-uncommitted',
  'diffs.slow',
  'diffs.failed',
  'refresh',
  'refresh.unviewed',
  'refresh.clicked',
  'refresh.clicked-pending',
  'errors',
  'branch-picker',
  ...['input', 'swap', 'picker'].map((v) => `refs.${v}`),
  ...['all', 'one', 'range'].map((v) => `commits.${v}`),
  ...Object.entries(SETTINGS).flatMap(([name, values]) => values.map((v) => `setting.${name}.${v}`)),
  'view.unified',
  'view.split',
  'collapse.click',
  'collapse.o',
  'collapse-all',
  'expand-all',
  'viewed.checkbox',
  'viewed.x',
  'unviewed',
  'show-big',
  ...['down', 'up', 'all'].map((v) => `expand.${v}`),
  'expand.lines',
  'filter',
  'search',
  'search.no-matches',
  'search-step',
  ...SHORTCUTS.map((k) => `key.${k}`),
  'note.open-line',
  'note.open-file',
  'note.add',
  'note.edit',
  'note.delete',
  'note.cancel',
  'note.resolve',
  'note.unresolve',
  'note.chars',
  'notes-dialog',
  'notes-export.copy',
  'notes-export.download',
  'notes-clear',
  'copy-path',
  'help',
  'files.focused',
  ...AREAS.flatMap((a) => [`click.${a}`, `click.dead.${a}`, `copy.${a}`]),
  'copy.chars',
  ...PASTE_TARGETS.map((t) => `paste.${t}`),
  'paste.chars',
]);

/** Click targets are names from Margin's own page (`act:viewed`, `#swap`), never text or paths. */
const CLICK_TARGET =
  /^click\.target\.(act:[a-z-]{1,24}|#[A-Za-z]{1,24}|view:(unified|split)|line-number|tree-file|tree-folder|resolved-note|picker-branch|commit)$/;

export const isStatKey = (key: string): boolean => STAT_KEYS.has(key) || CLICK_TARGET.test(key);

/** The counters one tracked event adds to. Anything not listed here counts for nothing. */
export function statsFor(e: UsageEvent): Counts {
  const c: Counts = {};
  const add = (key: string | null, n = 1): void => {
    if (key && n > 0 && isStatKey(key)) c[key] = (c[key] ?? 0) + n;
  };
  const area = one(AREAS, e['area']);
  switch (e.type) {
    case 'session-start':
      add('sessions');
      break;
    case 'diff-loaded':
      add('diffs.loaded');
      add('diffs.files', num(e['files']));
      if (num(e['uncommitted'])) add('diffs.with-uncommitted');
      if (num(e['ms']) > 1500) add('diffs.slow');
      break;
    case 'diff-error':
      add('diffs.failed');
      break;
    case 'error':
      add('errors');
      break;
    case 'refresh':
      add('refresh');
      add('refresh.unviewed', num(e['unviewed']));
      break;
    case 'refresh-click':
      add(e['pending'] ? 'refresh.clicked-pending' : 'refresh.clicked');
      break;
    case 'branch-picker':
      add('branch-picker');
      break;
    case 'refs':
      add(`refs.${one(['input', 'swap', 'picker'], e['via'])}`);
      break;
    case 'commits':
      add(`commits.${one(['all', 'one', 'range'], e['pick'])}`);
      break;
    case 'setting': {
      const name = String(e['name']);
      const values = SETTINGS[name];
      if (values) add(`setting.${name}.${one(values, String(e['value']))}`);
      break;
    }
    case 'view':
      add(`view.${one(['unified', 'split'], e['view'])}`);
      break;
    case 'collapse':
      add(`collapse.${one(['click', 'o'], e['via'])}`);
      break;
    case 'collapse-all':
      add(e['collapsed'] ? 'collapse-all' : 'expand-all');
      break;
    case 'viewed':
      add(e['viewed'] ? `viewed.${one(['checkbox', 'x'], e['via'])}` : 'unviewed');
      break;
    case 'show-big':
      add('show-big');
      break;
    case 'expand':
      add(`expand.${one(['down', 'up', 'all'], e['dir'])}`);
      add('expand.lines', num(e['lines']));
      break;
    case 'filter':
      add('filter');
      break;
    case 'search':
      add('search');
      if (!num(e['matches'])) add('search.no-matches');
      break;
    case 'search-step':
      add('search-step');
      break;
    case 'key':
      add(`key.${one(SHORTCUTS, e['key'])}`);
      break;
    case 'note-open':
      add(e['side'] === 'file' ? 'note.open-file' : 'note.open-line');
      break;
    case 'note-save':
      add(`note.${one(['add', 'edit', 'delete'], e['action'])}`);
      add('note.chars', num(e['chars']));
      break;
    case 'note-cancel':
      add('note.cancel');
      break;
    case 'note-resolve':
      add(e['resolved'] === true ? 'note.resolve' : 'note.unresolve');
      break;
    case 'note-delete':
      add('note.delete');
      break;
    case 'notes-dialog':
      add('notes-dialog');
      break;
    case 'notes-export':
      add(`notes-export.${one(['copy', 'download'], e['how'])}`);
      break;
    case 'notes-clear':
      add('notes-clear');
      break;
    case 'copy-path':
      add('copy-path');
      break;
    case 'help':
      add('help');
      break;
    case 'file-focus':
      add('files.focused');
      break;
    case 'click':
      add(`click.${area}`);
      if (!e['interactive'] && !num(e['selected'])) add(`click.dead.${area}`);
      if (e['interactive']) add(`click.target.${String(e['target'])}`);
      break;
    case 'copy':
      add(`copy.${area}`);
      add('copy.chars', num(e['chars']));
      break;
    case 'paste':
      add(`paste.${one(PASTE_TARGETS, e['target'])}`);
      add('paste.chars', num(e['chars']));
      break;
    case 'active-minute':
      add('minutes.active');
      break;
  }
  return c;
}

/** Add `more` into `into`. */
export function addCounts(into: Counts, more: Counts): Counts {
  for (const [k, n] of Object.entries(more)) into[k] = (into[k] ?? 0) + n;
  return into;
}
