// Recording mode (`margin --record`): logs what the reader does so a usage report can be built.
// Off unless the server was started with --record; then a "Recording" badge shows in the header.

import type { Meta, ReportResult } from '../shared/api.ts';
import type { UsageEvent, UsageEventType, UsageValue } from '../shared/usage.ts';
import { $, debounce, toast } from './dom.ts';
import { prefs, state } from './state.ts';

const FLUSH_MS = 4000;
const SCROLL_SAMPLE_MS = 750;

let enabled = false;
let session = '';
let started = 0;
let queue: UsageEvent[] = [];

export function track(type: UsageEventType, fields: Record<string, UsageValue | undefined> = {}): void {
  if (!enabled) return;
  const event: UsageEvent = { t: Math.round(performance.now() - started), type };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) event[k] = v;
  queue.push(event);
}

function flush(): Promise<unknown> {
  if (!queue.length) return Promise.resolve();
  const events = queue;
  queue = [];
  // keepalive lets the last batch go out while the tab is closing.
  return fetch('/api/usage', {
    method: 'POST',
    keepalive: true,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session, events }),
  }).catch(() => {});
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
  'button, a, input, select, textarea, summary, label, [data-act], [data-branch], td.num[data-k], .titem';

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
  else if (is('td.num')) target = 'line-number';
  else if (is('.titem')) target = 'tree-file';
  else if (is('summary')) target = 'tree-folder';
  else if (h.dataset['view']) target = `view:${h.dataset['view']}`;
  else if (h.id) target = `#${h.id}`;
  else if (h.closest('label')?.querySelector('input')?.id)
    target = `#${h.closest('label')!.querySelector('input')!.id}`;
  else target = `${h.tagName.toLowerCase()}:${(h.textContent ?? '').trim().slice(0, 24)}`;
  return { target, area, interactive: true };
}

export function startRecording(meta: Meta): void {
  if (!meta.record) return;
  enabled = true;
  session = crypto.randomUUID();
  started = performance.now();
  $('#recording').hidden = false;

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
  addEventListener('error', (e) => track('error', { message: e.message, where: `${e.filename}:${e.lineno}` }));
  addEventListener('unhandledrejection', (e) => track('error', { message: String(e.reason), where: 'promise' }));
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
