// What the reader does, two ways:
// - recording (`margin --record`): every event in detail, for a usage report. A "Recording" badge
//   shows in the header.
// - usage stats (on unless turned off): the same events boiled down to fixed counters by
//   `statsFor` in src/shared/stats.ts, never paths, branches, search terms or text.

import type { Meta, ReportResult } from '../shared/api.ts';
import { addCounts, type Counts, statsFor } from '../shared/stats.ts';
import type { UsageEvent, UsageEventType, UsageValue } from '../shared/usage.ts';
import { $, debounce, toast } from './dom.ts';
import { prefs, state } from './state.ts';

const FLUSH_MS = 4000;
const STATS_FLUSH_MS = 30_000;
const SCROLL_SAMPLE_MS = 750;
const IDLE_MS = 2 * 60_000;

let recording = false;
let counting = false;
let session = '';
let started = performance.now();
let queue: UsageEvent[] = [];
let counts: Counts = {};

export function track(type: UsageEventType, fields: Record<string, UsageValue | undefined> = {}): void {
  if (!recording && !counting) return;
  const event: UsageEvent = { t: Math.round(performance.now() - started), type };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) event[k] = v;
  if (recording) queue.push(event);
  if (counting) addCounts(counts, statsFor(event));
}

// keepalive lets the last batch go out while the tab is closing.
const post = (url: string, body: unknown): Promise<unknown> =>
  fetch(url, {
    method: 'POST',
    keepalive: true,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {});

function flush(): Promise<unknown> {
  if (!queue.length) return Promise.resolve();
  const events = queue;
  queue = [];
  return post('/api/usage', { session, events });
}

function flushStats(): void {
  if (!Object.keys(counts).length) return;
  void post('/api/stats', { counts });
  counts = {};
}

/** Turn the usage stats on or off from the page; the server remembers it for every repo. */
export function setCounting(on: boolean): void {
  if (!on) counts = {};
  counting = on;
  void post('/api/analytics', { on });
}

const viewport = (): string => `${innerWidth}x${innerHeight}`;

const AREAS: [string, string][] = [
  ['header.top', 'toolbar'],
  ['aside.side', 'sidebar'],
  ['.fhead', 'file-header'],
  ['.note-editor', 'note-editor'],
  ['.note', 'note'],
  ['.fbody', 'file-body'],
  ['dialog', 'dialog'],
  ['.picker', 'branch-picker'],
];
const INTERACTIVE =
  'button, a, input, select, textarea, summary, label, [data-act], [data-branch], [data-commit], td.num[data-k], .titem';

/** A short, stable name for what was clicked: the thing a person would say they clicked on. */
function describe(el: Element): { target: string; area: string; interactive: boolean } {
  const area = AREAS.find(([sel]) => el.closest(sel))?.[1] ?? 'page';
  const hit = el.closest(INTERACTIVE);
  if (!hit) {
    const cls = el.classList[0] ? `.${el.classList[0]}` : '';
    return { target: `${el.tagName.toLowerCase()}${cls}`, area, interactive: false };
  }
  const h = hit as HTMLElement;
  const is = (selector: string): boolean => h.matches(selector);
  let target: string;
  if (h.dataset['act']) target = `act:${h.dataset['act']}`;
  else if (h.dataset['branch']) target = 'picker-branch';
  else if (h.dataset['commit']) target = 'commit';
  else if (is('td.num')) target = 'line-number';
  else if (is('.titem')) target = 'tree-file';
  else if (is('summary')) target = h.closest('.note') ? 'resolved-note' : 'tree-folder';
  else if (h.dataset['view']) target = `view:${h.dataset['view']}`;
  else if (h.id) target = `#${h.id}`;
  else if (h.closest('label')?.querySelector('input')?.id)
    target = `#${h.closest('label')!.querySelector('input')!.id}`;
  else target = `${h.tagName.toLowerCase()}:${(h.textContent ?? '').trim().slice(0, 24)}`;
  return { target, area, interactive: true };
}

const PASTE_TARGETS: [string, string][] = [
  ['.note-editor', 'note-editor'],
  ['#summary', 'summary'],
  ['#q', 'search'],
  ['#filter', 'filter'],
  ['#head, #base', 'branch'],
];

/** How much text is selected, in the page or in the focused text box. */
function selectedChars(): number {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
    return Math.abs((el.selectionEnd ?? 0) - (el.selectionStart ?? 0));
  return document.getSelection()?.toString().length ?? 0;
}

export function startTracking(meta: Meta): void {
  recording = meta.record;
  counting = meta.analytics;
  session = crypto.randomUUID();
  started = performance.now();
  $<HTMLInputElement>('#stats').checked = meta.analytics;
  // Listeners go in either way, so stats can be turned on from the page; track() drops events when off.
  bindCounting();
  if (recording) startRecording();
  track('session-start', {
    at: new Date().toISOString(),
    repo: meta.repo,
    base: state.base,
    head: state.head,
    viewport: viewport(),
    view: prefs.view,
    ctx: prefs.ctx,
    mode: prefs.mode,
    ws: prefs.ws,
  });
}

function bindCounting(): void {
  document.addEventListener(
    'click',
    (e) => {
      if (!(e.target instanceof Element)) return;
      // Clicking a label fires a second click on its checkbox; record just that one.
      if (e.target instanceof HTMLLabelElement && e.target.control) return;
      // A click that ends a text selection (drag or double-click) is selecting, not a dead click.
      const selected = document.getSelection()?.toString().length ?? 0;
      track('click', { ...describe(e.target), x: e.clientX, y: e.clientY, selected });
    },
    { capture: true },
  );
  document.addEventListener('copy', () => {
    const from = document.getSelection()?.anchorNode;
    const el = from instanceof Element ? from : (from?.parentElement ?? document.activeElement);
    track('copy', { area: el ? describe(el).area : 'page', chars: selectedChars() });
  });
  document.addEventListener('paste', (e) => {
    const el = e.target instanceof Element ? e.target : null;
    const target = PASTE_TARGETS.find(([sel]) => el?.closest(sel))?.[1] ?? 'other';
    track('paste', { target, chars: e.clipboardData?.getData('text').length ?? 0 });
  });
  // A minute counts as active when the tab is visible and you did something in the last two.
  let lastInput = performance.now();
  for (const type of ['pointerdown', 'keydown', 'wheel'])
    addEventListener(type, () => (lastInput = performance.now()), { passive: true, capture: true });
  setInterval(() => {
    if (document.visibilityState === 'visible' && performance.now() - lastInput < IDLE_MS) track('active-minute');
  }, 60_000);
  addEventListener('error', (e) => track('error', { message: e.message, where: `${e.filename}:${e.lineno}` }));
  addEventListener('unhandledrejection', (e) => track('error', { message: String(e.reason), where: 'promise' }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushStats();
  });
  addEventListener('pagehide', flushStats);
  setInterval(flushStats, STATS_FLUSH_MS);
}

function startRecording(): void {
  $('#recording').hidden = false;

  let lastSample = 0;
  $('#files').addEventListener(
    'scroll',
    (e) => {
      const now = performance.now();
      if (now - lastSample < SCROLL_SAMPLE_MS) return;
      lastSample = now;
      const el = e.currentTarget as HTMLElement;
      track('scroll', {
        top: Math.round(el.scrollTop),
        height: el.scrollHeight,
        viewport: el.clientHeight,
        file: state.files[state.current]?.path ?? null,
      });
    },
    { passive: true },
  );

  document.addEventListener('visibilitychange', () => {
    track('visibility', { state: document.visibilityState });
    if (document.visibilityState === 'hidden') void flush();
  });
  addEventListener(
    'resize',
    debounce(() => track('resize', { viewport: viewport() }), 500),
  );
  addEventListener('pagehide', () => void flush());
  setInterval(() => void flush(), FLUSH_MS);
  bindReportMenu();
}

/** The Recording badge opens a menu that writes the usage report from the page. */
function bindReportMenu(): void {
  const result = $('#reportResult');
  $('#makeReport').addEventListener('click', async () => {
    track('report');
    await flush(); // include this session up to now
    const res = await fetch('/api/report', { method: 'POST' });
    if (!res.ok) return toast("Couldn't create the report");
    const { file, sessions } = (await res.json()) as ReportResult;
    $('#reportPath').textContent = file;
    result.hidden = false;
    toast(`Report from ${sessions} session${sessions === 1 ? '' : 's'} saved`);
  });
  $('#copyReportPath').addEventListener('click', () => {
    void navigator.clipboard.writeText($('#reportPath').textContent ?? '').then(() => toast('Path copied'));
  });
}
