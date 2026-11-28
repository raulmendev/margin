import type { DiffFile, Hunk, Line } from './types.ts';

const BIG_LINES = 1500;
const BIG_FILE =
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|composer\.lock|Gemfile\.lock|poetry\.lock)$|\.min\.(js|css)$|\.map$/;
const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

type RawLine = Omit<Line, 'id' | 'side' | 'num' | 'key'>;
type RawHunk = Omit<Hunk, 'lines'> & { lines: RawLine[] };
type RawFile = Omit<DiffFile, 'i' | 'path' | 'big' | 'hunks'> & { hunks: RawHunk[] };

/** Git quotes paths with unusual characters as C-style strings. */
export function unquote(p: string): string {
  if (p.startsWith('"') && p.endsWith('"')) {
    try {
      return JSON.parse(p) as string;
    } catch {
      return p.slice(1, -1);
    }
  }
  return p;
}

/** Folders before files at each level, then alphabetical: the order of the sidebar tree. */
export function treeOrder(a: string, b: string): number {
  const A = a.split('/');
  const B = b.split('/');
  for (let k = 0; ; k++) {
    const aFile = k === A.length - 1;
    const bFile = k === B.length - 1;
    if (A[k] !== B[k]) return aFile !== bFile ? (aFile ? 1 : -1) : A[k]!.localeCompare(B[k]!);
    if (aFile || bFile) return aFile ? -1 : 1;
  }
}

/** Parse `git diff` output into files in tree order. */
export function parsePatch(text: string): DiffFile[] {
  const raw: RawFile[] = [];
  let f: RawFile | null = null;
  let h: RawHunk | null = null;
  let o = 0;
  let n = 0;
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/);
      f = { oldPath: m?.[1] ?? '', newPath: m?.[2] ?? '', status: 'M', hunks: [], add: 0, del: 0, binary: false };
      raw.push(f);
      h = null;
      continue;
    }
    if (!f) continue;
    const hm = line.startsWith('@@') ? line.match(HUNK_HEADER) : null;
    if (hm) {
      h = {
        oldStart: +hm[1]!,
        newStart: +hm[2]!,
        newLen: hm[3] === undefined ? 1 : +hm[3],
        fn: hm[4] ?? '',
        lines: [],
      };
      o = h.oldStart;
      n = h.newStart;
      f.hunks.push(h);
      continue;
    }
    if (!h) {
      readHeader(f, line);
      continue;
    }
    const c = line[0];
    if (c === '+') {
      h.lines.push({ t: 'add', text: line.slice(1), n: n++ });
      f.add++;
    } else if (c === '-') {
      h.lines.push({ t: 'del', text: line.slice(1), o: o++ });
      f.del++;
    } else if (c === '\\') {
      const last = h.lines.at(-1);
      if (last) last.noEol = true;
    } else {
      h.lines.push({ t: 'ctx', text: line.slice(1), o: o++, n: n++ });
    }
  }

  const withPaths = raw.map((file) => ({ ...file, path: file.status === 'D' ? file.oldPath : file.newPath }));
  withPaths.sort((a, b) => treeOrder(a.path, b.path)); // same order as the sidebar, so j/k follows it
  return withPaths.map((file, i) => ({
    ...file,
    i,
    big: file.add + file.del > BIG_LINES || BIG_FILE.test(file.path),
    hunks: file.hunks.map((hunk, hi) => ({
      ...hunk,
      lines: hunk.lines.map((l, li) => indexLine(l, i, hi, li, file.path)),
    })),
  }));
}

export type RawDiffLine = Pick<Line, 't' | 'text' | 'o' | 'n' | 'noEol'>;

/** Give a line its id (position in the diff) and key (side and number, stable across reloads). */
export function indexLine(l: RawDiffLine, file: number, hunk: number, line: number, path: string): Line {
  const side = l.t === 'del' ? 'old' : 'new';
  const num = (side === 'old' ? l.o : l.n)!;
  return {
    t: l.t,
    text: l.text,
    o: l.o,
    n: l.n,
    noEol: l.noEol,
    id: `${file}:${hunk}:${line}`,
    side,
    num,
    key: `${path}|${side}|${num}`,
  };
}

function readHeader(f: RawFile, line: string): void {
  if (line.startsWith('new file mode')) f.status = 'A';
  else if (line.startsWith('deleted file mode')) f.status = 'D';
  else if (line.startsWith('rename from ')) {
    f.status = 'R';
    f.oldPath = unquote(line.slice(12));
  } else if (line.startsWith('rename to ')) f.newPath = unquote(line.slice(10));
  else if (line.startsWith('similarity index ')) f.similarity = line.slice(17);
  else if (line.startsWith('Binary files') || line.startsWith('GIT binary patch')) f.binary = true;
  else if (line.startsWith('--- ')) {
    const p = unquote(line.slice(4));
    if (p !== '/dev/null') f.oldPath = p.replace(/^a\//, '');
  } else if (line.startsWith('+++ ')) {
    const p = unquote(line.slice(4));
    if (p !== '/dev/null') f.newPath = p.replace(/^b\//, '');
  }
}
