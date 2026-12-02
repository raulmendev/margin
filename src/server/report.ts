// Turn recorded sessions into a Markdown usage report: what was used, how reading went, and where
// the reader hit friction. Pure: sessions in, Markdown out.

import type { UsageEvent } from '../shared/usage.ts';
import type { Session } from './usage-store.ts';

const IDLE_GAP_MS = 120_000; // a longer pause than this counts as away, not reading
const RAGE_WINDOW_MS = 1200;
const RAGE_CLICKS = 3;
const BOUNCE_WINDOW_MS = 30_000;
const BOUNCE_MIN_STAY_MS = 1000; // shorter stays are scroll jitter between small files, not a decision
const SKIM_SPEED = 2; // viewports per second: faster than anyone reads
const SLOW_LOAD_MS = 1500;
const TIMELINE_LIMIT = 200;

/** Features worth knowing about when they're never touched: label → test on an event. */
const FEATURES: [string, (e: UsageEvent) => boolean][] = [
  ['Split view', (e) => e.type === 'view' && e['view'] === 'split'],
  ['Search', (e) => e.type === 'search'],
  ['Search next/previous', (e) => e.type === 'search-step'],
  ['File filter', (e) => e.type === 'filter'],
  ['Line note', (e) => e.type === 'note-save' && e['action'] === 'add' && e['side'] !== 'file'],
  ['File note', (e) => e.type === 'note-save' && e['action'] === 'add' && e['side'] === 'file'],
  ['Edit a note', (e) => e.type === 'note-save' && e['action'] === 'edit'],
  ['Resolve a note', (e) => e.type === 'note-resolve' && e['resolved'] === true],
  ['Notes dialog', (e) => e.type === 'notes-dialog'],
  ['Copy notes as Markdown', (e) => e.type === 'notes-export' && e['how'] === 'copy'],
  ['Download notes', (e) => e.type === 'notes-export' && e['how'] === 'download'],
  ['Mark file viewed', (e) => e.type === 'viewed' && e['viewed'] === true],
  ['Collapse one file', (e) => e.type === 'collapse'],
  ['Collapse/expand all', (e) => e.type === 'collapse-all'],
  ['Show a large diff', (e) => e.type === 'show-big'],
  ['Show more context (imports, hidden lines)', (e) => e.type === 'expand'],
  ['Change context lines', (e) => e.type === 'setting' && e['name'] === 'ctx'],
  ['Compare mode (tips)', (e) => e.type === 'setting' && e['name'] === 'mode'],
  ['Hide whitespace', (e) => e.type === 'setting' && e['name'] === 'ws'],
  ['Turn uncommitted changes off/on', (e) => e.type === 'setting' && e['name'] === 'wt'],
  ['Switch branches in the page', (e) => e.type === 'refs'],
  ['Pick one commit', (e) => e.type === 'commits' && e['pick'] === 'one'],
  ['Pick a range of commits', (e) => e.type === 'commits' && e['pick'] === 'range'],
  ['Copy path', (e) => e.type === 'copy-path'],
  ['Shortcut help', (e) => e.type === 'help'],
  ...['j', 'k', 'x', 'o', 'v', '/', 'f', 'N', 'c', '[', ']'].map((k): [string, (e: UsageEvent) => boolean] => [
    `Shortcut ${k}`,
    (e) => e.type === 'key' && e['key'] === k,
  ]),
];

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
const mmss = (ms: number): string => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const secs = (ms: number): string => `${Math.round(ms / 1000)}s`;
const minutes = (ms: number): string => (ms < 60_000 ? secs(ms) : `${(ms / 60_000).toFixed(1)} min`);
const pct = (a: number, b: number): string => (b ? `${Math.round((a / b) * 100)}%` : '–');
const median = (xs: number[]): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};
const table = (head: string[], rows: (string | number)[][]): string =>
  rows.length
    ? [
        `| ${head.join(' | ')} |`,
        `|${head.map(() => '---').join('|')}|`,
        ...rows.map((r) => `| ${r.join(' | ')} |`),
      ].join('\n')
    : '_none_';
const code = (s: unknown): string => `\`${str(s).replaceAll('`', "'").replaceAll('|', '\\|')}\``;

/** Milliseconds actually spent between two moments: idle gaps and hidden-tab time don't count. */
function activeTime(events: UsageEvent[], from: number, to: number): number {
  let total = 0;
  let hidden = false;
  let prev = from;
  for (const e of events) {
    if (e.t <= from) {
      if (e.type === 'visibility') hidden = e['state'] === 'hidden';
      continue;
    }
    const at = Math.min(e.t, to);
    if (!hidden) total += Math.min(at - prev, IDLE_GAP_MS);
    prev = at;
    if (e.t >= to) break;
    if (e.type === 'visibility') hidden = e['state'] === 'hidden';
  }
  if (prev < to && !hidden) total += Math.min(to - prev, IDLE_GAP_MS);
  return total;
}

interface Dwell {
  path: string;
  changed: number;
  ms: number;
}

interface SessionSummary {
  s: Session;
  at: string;
  repo: string;
  pairs: string[];
  active: number;
  filesInDiff: number;
  dwells: Dwell[];
  counts: Record<string, number>;
}

function summarize(s: Session): SessionSummary {
  const ev = s.events;
  const start = ev.find((e) => e.type === 'session-start');
  const end = ev.at(-1)!.t;
  const focus = ev.filter((e) => e.type === 'file-focus');
  const dwells = focus.map((e, k) => ({
    path: str(e['path']),
    changed: num(e['add']) + num(e['del']),
    ms: activeTime(ev, e.t, focus[k + 1]?.t ?? end),
  }));
  const loads = ev.filter((e) => e.type === 'diff-loaded');
  const counts: Record<string, number> = {};
  for (const e of ev) counts[e.type] = (counts[e.type] ?? 0) + 1;
  return {
    s,
    at: str(start?.['at']),
    repo: str(start?.['repo']),
    pairs: [...new Set(loads.map((e) => `${str(e['base'])}...${str(e['head'])}`))],
    active: activeTime(ev, 0, end),
    filesInDiff: Math.max(0, ...loads.map((e) => num(e['files']))),
    dwells,
    counts,
  };
}

function rageClicks(sessions: Session[]): Map<string, number> {
  const found = new Map<string, number>();
  for (const { events } of sessions) {
    const clicks = events.filter((e) => e.type === 'click');
    for (let i = 0; i + RAGE_CLICKS - 1 < clicks.length; i++) {
      const run = clicks.slice(i, i + RAGE_CLICKS);
      const same = run.every((c) => c['target'] === run[0]!['target']);
      if (same && run.at(-1)!.t - run[0]!.t <= RAGE_WINDOW_MS) {
        const key = `${str(run[0]!['target'])} (${str(run[0]!['area'])})`;
        found.set(key, (found.get(key) ?? 0) + 1);
        i += RAGE_CLICKS - 1;
      }
    }
  }
  return found;
}

/** A → B → A, back within a short window: left a file and came straight back to it. */
function bounces(sessions: Session[]): Map<string, number> {
  const found = new Map<string, number>();
  for (const { events } of sessions) {
    const focus = events.filter((e) => e.type === 'file-focus');
    for (let i = 2; i < focus.length; i++) {
      const [a, b, c] = [focus[i - 2]!, focus[i - 1]!, focus[i]!];
      const stay = c.t - b.t;
      // With several small files on screen at once, "current" flips as you scroll: not a decision.
      const crowded = num(b['onScreen']) > 1 || num(c['onScreen']) > 1;
      if (
        !crowded &&
        a['path'] === c['path'] &&
        a['path'] !== b['path'] &&
        stay >= BOUNCE_MIN_STAY_MS &&
        stay <= BOUNCE_WINDOW_MS
      ) {
        const key = str(a['path']);
        found.set(key, (found.get(key) ?? 0) + 1);
      }
    }
  }
  return found;
}

function scrolling(sessions: Session[]): { screens: number; skimmedScreens: number } {
  let screens = 0;
  let skimmedScreens = 0;
  for (const { events } of sessions) {
    const samples = events.filter((e) => e.type === 'scroll');
    for (let i = 1; i < samples.length; i++) {
      const [a, b] = [samples[i - 1]!, samples[i]!];
      const viewport = num(b['viewport']) || 1;
      const moved = Math.abs(num(b['top']) - num(a['top'])) / viewport;
      const seconds = Math.max((b.t - a.t) / 1000, 0.001);
      if (b.t - a.t > 5000) continue; // separate scroll gestures
      screens += moved;
      if (moved / seconds > SKIM_SPEED) skimmedScreens += moved;
    }
  }
  return { screens, skimmedScreens };
}

function countBy(events: UsageEvent[], key: (e: UsageEvent) => string): [string, number][] {
  const m = new Map<string, number>();
  for (const e of events) m.set(key(e), (m.get(key(e)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
}

function timeline(s: Session): string[] {
  const out: string[] = [];
  const ev = s.events;
  for (let i = 0; i < ev.length && out.length < TIMELINE_LIMIT; i++) {
    const e = ev[i]!;
    if (e.type === 'scroll' || e.type === 'file-focus') {
      // Fold a run of scrolling into one line: how far, and which files went past.
      let j = i;
      const files: string[] = [];
      while (j < ev.length && (ev[j]!.type === 'scroll' || ev[j]!.type === 'file-focus')) {
        if (ev[j]!.type === 'file-focus') files.push(str(ev[j]!['path']).split('/').pop()!);
        j++;
      }
      const samples = ev.slice(i, j).filter((x) => x.type === 'scroll');
      if (samples.length < 2) {
        // Moved by jumping (j/k, sidebar), not scrolling: list each file reached.
        for (const x of ev.slice(i, j).filter((x) => x.type === 'file-focus')) {
          out.push(`${mmss(x.t)}  file-focus ${str(x['path'])} (+${num(x['add'])} −${num(x['del'])})`);
        }
        i = j - 1;
        continue;
      }
      const vp = num(samples[0]?.['viewport']) || 1;
      const dist = samples.length > 1 ? (num(samples.at(-1)!['top']) - num(samples[0]!['top'])) / vp : 0;
      const dir = dist >= 0 ? '↓' : '↑';
      const passed = files.length
        ? `, through ${files.length} file(s): ${files.slice(0, 6).join(', ')}${files.length > 6 ? ', …' : ''}`
        : '';
      out.push(
        `${mmss(e.t)}  scroll ${dir} ${Math.abs(dist).toFixed(1)} screens over ${secs(ev[j - 1]!.t - e.t)}${passed}`,
      );
      i = j - 1;
      continue;
    }
    const { t, type, ...rest } = e;
    if (type === 'click') {
      const how = num(rest['selected'])
        ? ` (selected ${num(rest['selected'])} chars)`
        : rest['interactive']
          ? ''
          : ' (not clickable)';
      out.push(`${mmss(t)}  click ${str(rest['target'])} [${str(rest['area'])}]${how}`);
      continue;
    }
    const detail = Object.entries(rest)
      .filter(([k]) => k !== 'at')
      .map(([k, v]) => `${k}=${str(v)}`)
      .join(' ');
    out.push(`${mmss(t)}  ${type}${detail ? ` ${detail}` : ''}`);
  }
  if (out.length >= TIMELINE_LIMIT)
    out.push(`… (${ev.length} events in total; timeline cut at ${TIMELINE_LIMIT} lines)`);
  return out;
}

export function buildReport(sessions: Session[], generatedAt = new Date()): string {
  const all = sessions.flatMap((s) => s.events);
  const sums = sessions.map(summarize);
  const out: string[] = [];
  const add = (...lines: string[]): void => void out.push(...lines);

  add(
    '# Margin usage report',
    '',
    `Generated ${generatedAt.toISOString()} from ${sessions.length} recorded session(s).`,
    '',
    '> Recorded with `margin --record`. Times are *active* time: pauses over 2 minutes and time with the tab',
    '> hidden are left out. Events cover actions, paths and search terms, never code or note text.',
    '',
  );
  if (!sessions.length) {
    add('No sessions recorded yet. Start Margin with `margin --record`, review something, then run `margin report`.');
    return out.join('\n') + '\n';
  }

  add(
    '## Sessions',
    '',
    table(
      [
        'Started',
        'Repo',
        'Compared',
        'Active',
        'Files in diff',
        'Files looked at',
        'Marked viewed',
        'Notes added',
        'Searches',
      ],
      sums.map((x) => [
        x.at.replace('T', ' ').slice(0, 16),
        x.repo,
        x.pairs.map(code).join('<br>') || '–',
        minutes(x.active),
        x.filesInDiff,
        `${new Set(x.dwells.map((d) => d.path)).size} (${pct(new Set(x.dwells.map((d) => d.path)).size, x.filesInDiff)})`,
        x.s.events.filter((e) => e.type === 'viewed' && e['viewed'] === true).length,
        x.s.events.filter((e) => e.type === 'note-save' && e['action'] === 'add').length,
        x.counts['search'] ?? 0,
      ]),
    ),
    '',
  );

  // ---- features
  const used = FEATURES.map(([label, test]) => [label, all.filter(test).length] as const);
  add(
    '## Feature use',
    '',
    table(
      ['Feature', 'Times'],
      used
        .filter(([, n]) => n)
        .sort((a, b) => b[1] - a[1])
        .map(([l, n]) => [l, n]),
    ),
    '',
    `**Never used:** ${
      used
        .filter(([, n]) => !n)
        .map(([l]) => l)
        .join(', ') || 'nothing — everything was used at least once'
    }.`,
    '',
  );

  const via = (type: string): string =>
    countBy(
      all.filter((e) => e.type === type),
      (e) => str(e['via']) || 'unknown',
    )
      .map(([k, n]) => `${k} ${n}`)
      .join(', ') || '–';
  const keyNext = all.filter((e) => e.type === 'key' && (e['key'] === 'j' || e['key'] === 'k')).length;
  const treeClicks = all.filter((e) => e.type === 'click' && e['target'] === 'tree-file').length;
  const stepKeys = all.filter((e) => e.type === 'key' && e['via'] === 'search').length;
  const stepClicks = all.filter(
    (e) => e.type === 'click' && (e['target'] === '#qnext' || e['target'] === '#qprev'),
  ).length;
  add(
    '### Keyboard or mouse',
    '',
    table(
      ['Action', 'How'],
      [
        ['Move between files', `j/k ${keyNext}, sidebar clicks ${treeClicks}, plus scrolling`],
        ['Mark viewed', via('viewed')],
        ['Collapse a file', via('collapse')],
        ['Next/previous match', `Enter ${stepKeys}, arrow buttons ${stepClicks}`],
        ['Change branches', via('refs')],
      ],
    ),
    '',
    '### Most clicked',
    '',
    table(
      ['Target', 'Area', 'Clicks'],
      countBy(
        all.filter((e) => e.type === 'click'),
        (e) => `${str(e['target'])}\u0000${str(e['area'])}`,
      )
        .slice(0, 20)
        .map(([k, n]) => {
          const [t, a] = k.split('\u0000');
          return [code(t), a!, n];
        }),
    ),
    '',
  );

  // ---- reading
  const dwells = sums.flatMap((x) => x.dwells).filter((d) => d.ms > 0);
  const byFile = new Map<string, Dwell>();
  for (const d of dwells) {
    const cur = byFile.get(d.path);
    byFile.set(d.path, { path: d.path, changed: d.changed, ms: (cur?.ms ?? 0) + d.ms });
  }
  const files = [...byFile.values()];
  const glanced = files.filter((f) => f.ms < 2000);
  const perHundred = files.filter((f) => f.changed > 0).map((f) => (f.ms / f.changed) * 100);
  const sc = scrolling(sessions);
  add(
    '## Reading',
    '',
    `- Files looked at: ${files.length}. Median time per file: ${secs(median(files.map((f) => f.ms)))}; median per 100 changed lines: ${secs(median(perHundred))}.`,
    `- Glanced at for under 2s: ${glanced.length} (${pct(glanced.length, files.length)}).`,
    `- Scrolled ${sc.screens.toFixed(0)} screens in total; ${pct(sc.skimmedScreens, sc.screens)} of that faster than ${SKIM_SPEED} screens/second (skimming, not reading).`,
    '',
    'Longest time spent:',
    '',
    table(
      ['File', 'Changed lines', 'Active time'],
      files
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 12)
        .map((f) => [code(f.path), f.changed, secs(f.ms)]),
    ),
    '',
  );

  // ---- friction
  const rage = rageClicks(sessions);
  const selections = countBy(
    all.filter((e) => e.type === 'click' && num(e['selected']) > 0),
    (e) => str(e['area']),
  );
  const dead = countBy(
    all.filter((e) => e.type === 'click' && e['interactive'] === false && !num(e['selected'])),
    (e) => `${str(e['target'])} in ${str(e['area'])}`,
  ).filter(([, n]) => n >= 2);
  const bounced = bounces(sessions);
  const noMatch = all.filter((e) => e.type === 'search' && e['matches'] === 0);
  const opened = all.filter((e) => e.type === 'note-open').length;
  const cancelled = all.filter((e) => e.type === 'note-cancel').length;
  const slow = all.filter((e) => e.type === 'diff-loaded' && num(e['ms']) > SLOW_LOAD_MS);
  const errors = all.filter((e) => e.type === 'error' || e.type === 'diff-error');
  const viewFlips = sessions.filter((s) => {
    const v = s.events.filter((e) => e.type === 'view');
    return v.some((e, i) => i >= 2 && e.t - v[i - 2]!.t < 60_000);
  }).length;
  add(
    '## Friction signals',
    '',
    `- **Repeated rapid clicks** (${RAGE_CLICKS}+ on the same thing within ${RAGE_WINDOW_MS / 1000}s): ${
      [...rage].map(([k, n]) => `${code(k)} ×${n}`).join(', ') || 'none'
    }`,
    `- **Clicks on things that do nothing** (2+ times): ${dead.map(([k, n]) => `${code(k)} ×${n}`).join(', ') || 'none'}`,
    `- **Selected text** (to copy or read closely): ${selections.map(([a, n]) => `${a} ×${n}`).join(', ') || 'none'}`,
    `- **Came straight back to a file** (A→B→A within ${BOUNCE_WINDOW_MS / 1000}s): ${
      [...bounced].map(([k, n]) => `${code(k)} ×${n}`).join(', ') || 'none'
    }`,
    `- **Searches with no matches:** ${noMatch.map((e) => code(e['q'])).join(', ') || 'none'}`,
    `- **Notes started then cancelled:** ${cancelled} of ${opened} opened`,
    `- **Flipped unified/split 3 times within a minute:** ${viewFlips} session(s)`,
    `- **Slow diff loads** (over ${SLOW_LOAD_MS / 1000}s): ${slow.map((e) => `${secs(num(e['ms']))} for ${num(e['files'])} files`).join(', ') || 'none'}`,
    `- **Errors:** ${errors.map((e) => code(e['message'])).join(', ') || 'none'}`,
    '',
  );

  // ---- timelines
  add('## Timelines', '');
  for (const x of sums) {
    add(
      `### ${x.at.replace('T', ' ').slice(0, 16)} · ${x.repo} · ${minutes(x.active)} active`,
      '',
      '```',
      ...timeline(x.s),
      '```',
      '',
    );
  }
  return out.join('\n').trimEnd() + '\n';
}
