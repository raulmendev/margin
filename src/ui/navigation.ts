// Which file is "current" (the one under the top of the viewport), and moving between files.

import { $ } from './dom.ts';
import { type FileView, state, visibleFiles } from './state.ts';
import { track } from './usage.ts';

export function trackCurrent(): void {
  const vis = visibleFiles();
  const box = $('#files').getBoundingClientRect();
  const top = box.top + 40;
  let cur = vis[0]?.i ?? -1;
  let onScreen = 0;
  for (const f of vis) {
    const r = f.sec.getBoundingClientRect();
    if (r.top > box.bottom) break;
    if (r.bottom > box.top) onScreen++;
    if (r.top <= top) cur = f.i;
  }
  if (cur === state.current) return;
  const prev = state.files[state.current];
  prev?.sec.classList.remove('current');
  prev?.item.setAttribute('aria-current', 'false');
  state.current = cur;
  const f = state.files[cur];
  if (!f) return;
  // onScreen > 1 means several files were in view: the "current" one is then a guess.
  track('file-focus', { path: f.path, add: f.add, del: f.del, collapsed: f.collapsed, index: f.i, onScreen });
  f.sec.classList.add('current');
  f.item.setAttribute('aria-current', 'true');
  f.item.scrollIntoView({ block: 'nearest' });
}

export function goToFile(f: FileView): void {
  $('#files').scrollTo({ top: f.sec.offsetTop - 12, behavior: 'instant' });
  f.sec.focus({ preventScroll: true });
  trackCurrent();
}

export function stepFile(dir: 1 | -1): void {
  const vis = visibleFiles();
  if (!vis.length) return;
  const pos = vis.findIndex((f) => f.i === state.current);
  goToFile(vis[Math.min(Math.max(pos + dir, 0), vis.length - 1)]!);
}
