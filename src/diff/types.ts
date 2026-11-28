export type LineType = 'add' | 'del' | 'ctx';
export type Side = 'old' | 'new';
export type FileStatus = 'A' | 'D' | 'M' | 'R';

/** A run of a line's text, and whether it differs from the paired line on the other side. */
export type Segment = [text: string, changed: boolean];

export interface Line {
  t: LineType;
  text: string;
  /** Line number in the old file (removed and context lines). */
  o?: number;
  /** Line number in the new file (added and context lines). */
  n?: number;
  noEol?: boolean;
  /** Unique within one parsed diff: `${file}:${hunk}:${line}`. */
  id: string;
  /** Which version of the file the line belongs to, and its number there. Notes attach to this. */
  side: Side;
  num: number;
  /** `${path}|${side}|${num}`: stable across reloads, so saved notes find their line again. */
  key: string;
  /** Set by prepareFile. */
  html?: string;
  pair?: Line;
  segs?: Segment[];
}

export interface Hunk {
  oldStart: number;
  newStart: number;
  newLen: number;
  /** The enclosing function or class git printed after the @@ header, if any. */
  fn: string;
  lines: Line[];
}

export interface LineRef {
  hunk: Hunk;
  index: number;
}

export interface DiffFile {
  /** Position in tree order; also used for element ids. */
  i: number;
  path: string;
  oldPath: string;
  newPath: string;
  status: FileStatus;
  similarity?: string;
  binary: boolean;
  hunks: Hunk[];
  add: number;
  del: number;
  /** Lockfiles, minified files and very large diffs start hidden. */
  big: boolean;
  /** Set by prepareFile. */
  prepared?: boolean;
  lineAt?: Map<string, LineRef>;
}
