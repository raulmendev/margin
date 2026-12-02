// Shapes exchanged between the local server and the page.

export interface Meta {
  /** Identifies a Margin server, so a second `margin` run can find and reuse it. */
  app: 'margin';
  repo: string;
  root: string;
  base: string;
  head: string;
  branches: string[];
  /** Remote branches that mirror a local one (origin/x next to x): left out of the branch picker. */
  remoteCopies: string[];
  /** Started with --record: the page logs usage for `margin report`. */
  record: boolean;
  /** Anonymous usage counters are on (see src/shared/stats.ts). */
  analytics: boolean;
}

/** POST /api/report: a report written from every recorded session, including this one. */
export interface ReportResult {
  file: string;
  sessions: number;
}

/** GET /api/uncommitted: paths with uncommitted changes, or null when `head` isn't checked out here. */
export interface Uncommitted {
  paths: string[] | null;
  /** New files left out of the diff: over 1 MB, or past the first 300. */
  skipped: string[];
}

/** A commit on the branch under review, for picking which changes to show. */
export interface Commit {
  sha: string;
  short: string;
  subject: string;
  author: string;
  /** Commit time, seconds since 1970. */
  date: number;
  /** More than one parent: shown against its first parent, the branch it was merged into. */
  merge: boolean;
}

/** GET /api/commits: commits on `head` that `base` doesn't have, oldest first. */
export interface Commits {
  commits: Commit[];
  /** The branch has more commits than are listed: only the newest are. */
  truncated: boolean;
}

/** Only the changes made by these commits, oldest to newest (inclusive); full SHAs. */
export interface CommitRange {
  from: string;
  to: string;
}

export interface ApiError {
  error: string;
}

/** 'pr' compares from where the branch split off (base...head); 'tips' compares the two tips (base..head). */
export type CompareMode = 'pr' | 'tips';

export type NoteSide = 'old' | 'new' | 'file';

export interface Note {
  id: string;
  /** Line key (`${path}|${side}|${line}`) or `${path}|file|0` for a note on the whole file. */
  key: string;
  path: string;
  side: NoteSide;
  line: number;
  snippet: string;
  text: string;
  created: number;
  /** When it was marked resolved, like a resolved conversation on GitHub; absent while open. */
  resolved?: number;
}

/** What is saved per branch pair, on disk in the repo's .git folder. */
export interface Review {
  viewed: string[];
  notes: Note[];
  summary: string;
}
