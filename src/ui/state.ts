import type { DiffFile, Line } from '../diff/types.ts';
import type { Commit, CommitRange, CompareMode, Meta, Note, Review } from '../shared/api.ts';

export type { Note } from '../shared/api.ts';

/** A diff file plus what the page knows about showing it. */
export interface FileView extends DiffFile {
  collapsed: boolean;
  /** The body holds the current full diff (not empty, stale, or the large-file placeholder). */
  rendered: boolean;
  /** A large file the reader chose to show. */
  revealed: boolean;
  /** Filtered out by the file filter. */
  hidden: boolean;
  sec: HTMLElement;
  item: HTMLElement;
  /** Code cells by line id; a context line has two in split view. */
  cells: Map<string, HTMLElement[]>;
  wordRanges: [Highlight, StaticRange][];
  /** The new version of the file, one string per line: fetched the first time more context is shown. */
  content?: string[];
}

/** Where a new note goes. */
export type NoteTarget = Pick<Note, 'key' | 'side' | 'line'>;

export interface Match {
  f: FileView;
  l: Line;
  start: number;
  end: number;
}

export type View = 'unified' | 'split';

interface Prefs {
  view: View;
  ctx: string;
  mode: CompareMode;
  ws: boolean;
  /** Show uncommitted changes when the branch under review is the one checked out. */
  uncommitted: boolean;
}

// Page settings stay in the browser. Kept from the tool's first name so saved settings still load.
const STORAGE_PREFIX = 'bdiff:';

/** A saved value, or null when it's missing or not valid JSON (edited by hand, or from an old version). */
function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

/** Only the saved settings this version understands, so a stale value can't leave a menu blank. */
function validPrefs(saved: Partial<Prefs>): Partial<Prefs> {
  const ok: Partial<Prefs> = {};
  if (saved.view === 'unified' || saved.view === 'split') ok.view = saved.view;
  if (saved.ctx === '3' || saved.ctx === '10' || saved.ctx === 'full') ok.ctx = saved.ctx;
  if (saved.mode === 'pr' || saved.mode === 'tips') ok.mode = saved.mode;
  if (typeof saved.ws === 'boolean') ok.ws = saved.ws;
  if (typeof saved.uncommitted === 'boolean') ok.uncommitted = saved.uncommitted;
  return ok;
}

export const prefs: Prefs = {
  view: 'unified',
  ctx: '3',
  mode: 'pr',
  ws: false,
  uncommitted: true,
  ...validPrefs(readJson<Partial<Prefs>>(STORAGE_PREFIX + 'prefs') ?? {}),
};
export const savePrefs = (): void => localStorage.setItem(STORAGE_PREFIX + 'prefs', JSON.stringify(prefs));
export const showsUncommitted = (): boolean => state.showsUncommittedFromUrl ?? prefs.uncommitted;

export const state = {
  meta: {
    app: 'margin',
    repo: '',
    root: '',
    base: '',
    head: '',
    branches: [],
    remoteCopies: [],
    record: false,
    analytics: false,
  } as Meta,
  base: '',
  head: '',
  /** Commits on the branch that the base doesn't have, oldest first: what the commit picker lists. */
  commits: [] as Commit[],
  commitsTruncated: false,
  /** Only these commits' changes are on screen; null shows the whole branch. */
  range: null as CommitRange | null,
  showsUncommittedFromUrl: null as boolean | null,
  /** The pair currently on screen, so a reload of the same pair can keep what was collapsed. */
  loadedPair: null as string | null,
  files: [] as FileView[],
  /** The branch under review is checked out here, so it can have uncommitted changes. */
  checkedOut: false,
  /** Paths with uncommitted changes, when those are part of the diff on screen; null otherwise. */
  uncommitted: null as Set<string> | null,
  /** What the diff on screen was built from, to tell whether a refresh found anything new. */
  shown: '',
  /** Each file's diff as loaded, to spot files that changed after you marked them viewed. */
  sigs: new Map<string, string>(),
  viewed: new Set<string>(),
  notes: [] as Note[],
  summary: '',
  notesByKey: new Map<string, Note[]>(),
  notesByPath: new Map<string, Note[]>(),
  current: -1,
  filter: '',
  search: { q: '', matches: [] as Match[], idx: -1 },
};

/**
 * What notes and viewed files are saved under: the branch pair, or the picked commits. Commits are
 * named by SHA, so their notes stay with them whichever branch you reach them from.
 */
export const pairName = (): string =>
  state.range ? `${state.range.from}^..${state.range.to}` : `${state.base}...${state.head}`;
export const fileKey = (path: string): string => `${path}|file|0`;
export const visibleFiles = (): FileView[] => state.files.filter((f) => !f.hidden);
export const fileOf = (el: Element): FileView =>
  state.files[Number((el.closest('.file') as HTMLElement).dataset['i'])]!;
export const isViewed = (f: DiffFile): boolean => state.viewed.has(f.path);
export const notesFor = (key: string): Note[] => state.notesByKey.get(key) ?? [];

export function toView(file: DiffFile, collapsed: boolean): FileView {
  return {
    ...file,
    collapsed,
    rendered: false,
    revealed: false,
    hidden: false,
    // Replaced by the real elements when the page is drawn.
    sec: document.createElement('section'),
    item: document.createElement('button'),
    cells: new Map(),
    wordRanges: [],
  };
}

/* ---------- review state: viewed files, notes and summary, per repo + branch pair ---------- */
// Saved by the server in the repo's .git folder, so it survives restarts and browser changes.

const reviewUrl = (pair: string): string => `/api/review?${new URLSearchParams({ pair })}`;

function indexNotes(): void {
  state.notesByKey = Map.groupBy(state.notes, (n) => n.key);
  state.notesByPath = Map.groupBy(state.notes, (n) => n.path);
}

function apply(review: Review | null): void {
  state.viewed = new Set(review?.viewed ?? []);
  state.notes = review?.notes ?? [];
  state.summary = review?.summary ?? '';
  indexNotes();
}

/** Reviews saved in the browser before they moved to disk: picked up once, then saved to disk. */
function takeBrowserReview(): Review | null {
  const key = `${STORAGE_PREFIX}${state.meta.root}:${pairName()}`;
  const r = readJson<Partial<Review>>(key);
  if (!r) return null;
  return { viewed: r.viewed ?? [], notes: r.notes ?? [], summary: r.summary ?? '' };
}

export async function loadReview(): Promise<void> {
  const res = await fetch(reviewUrl(pairName()));
  if (!res.ok) throw new Error(`couldn't load saved notes (${res.status})`);
  const saved = (await res.json()) as Review | null;
  const migrated = saved ? null : takeBrowserReview();
  apply(saved ?? migrated);
  if (migrated) saveReview();
}

// Saves go out one at a time, in order, so a slow earlier save can never overwrite a later one.
let saving: Promise<unknown> = Promise.resolve();

export function saveReview(): void {
  indexNotes();
  const pair = pairName();
  const review: Review = { viewed: [...state.viewed], notes: state.notes, summary: state.summary };
  const body = JSON.stringify(review);
  saving = saving
    .then(() => fetch(reviewUrl(pair), { method: 'PUT', headers: { 'content-type': 'application/json' }, body }))
    .then((res) => {
      if (!res.ok) throw new Error(String(res.status));
    })
    .catch((e: unknown) => {
      console.error('margin: saving notes failed', e);
      onSaveError();
    });
}

let onSaveError = (): void => {};
/** Lets the page show a message when a save fails, without this module touching the DOM. */
export const whenSaveFails = (fn: () => void): void => {
  onSaveError = fn;
};
