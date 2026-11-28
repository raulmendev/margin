import type { DiffFile, Line, Side } from '../diff/types.ts';
import type { CompareMode, Meta } from '../shared/api.ts';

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
}

export interface Note {
  id: string;
  /** Line key (see Line.key) or `${path}|file|0` for a note on the whole file. */
  key: string;
  path: string;
  side: Side | 'file';
  line: number;
  snippet: string;
  text: string;
  created: number;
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
}

// Kept from the tool's first name so notes and viewed ticks saved before the rename still load.
const STORAGE_PREFIX = 'bdiff:';

export const prefs: Prefs = {
  view: 'unified',
  ctx: '3',
  mode: 'pr',
  ws: false,
  ...(JSON.parse(localStorage.getItem(STORAGE_PREFIX + 'prefs') ?? '{}') as Partial<Prefs>),
};
export const savePrefs = (): void => localStorage.setItem(STORAGE_PREFIX + 'prefs', JSON.stringify(prefs));

export const state = {
  meta: { repo: '', root: '', base: '', head: '', branches: [] } as Meta,
  base: '',
  head: '',
  /** The pair currently on screen, so a reload of the same pair can keep what was collapsed. */
  loadedPair: null as string | null,
  files: [] as FileView[],
  viewed: new Set<string>(),
  notes: [] as Note[],
  summary: '',
  notesByKey: new Map<string, Note[]>(),
  notesByPath: new Map<string, Note[]>(),
  current: -1,
  filter: '',
  search: { q: '', matches: [] as Match[], idx: -1 },
};

export const pairName = (): string => `${state.base}...${state.head}`;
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

/* ---------- persistence: viewed files, notes and summary, per repo + branch pair ---------- */

interface SavedReview {
  viewed?: string[];
  notes?: Note[];
  summary?: string;
}

const reviewKey = (): string => `${STORAGE_PREFIX}${state.meta.root}:${pairName()}`;

function indexNotes(): void {
  state.notesByKey = Map.groupBy(state.notes, (n) => n.key);
  state.notesByPath = Map.groupBy(state.notes, (n) => n.path);
}

export function loadReview(): void {
  const saved = JSON.parse(localStorage.getItem(reviewKey()) ?? '{}') as SavedReview;
  state.viewed = new Set(saved.viewed ?? []);
  state.notes = saved.notes ?? [];
  state.summary = saved.summary ?? '';
  indexNotes();
}

export function saveReview(): void {
  indexNotes();
  const saved: SavedReview = { viewed: [...state.viewed], notes: state.notes, summary: state.summary };
  localStorage.setItem(reviewKey(), JSON.stringify(saved));
}
