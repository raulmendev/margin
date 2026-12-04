// Page entry point: load repo info, restore the toolbar, wire events, show the first diff.

import type { Meta } from '../shared/api.ts';
import { esc } from '../shared/html.ts';
import { loadDiff, syncViewButtons } from './actions.ts';
import { $ } from './dom.ts';
import { bindEvents } from './events.ts';
import { prefs, showsUncommitted, state } from './state.ts';
import { startTracking } from './usage.ts';

async function init(): Promise<void> {
  state.meta = (await (await fetch('/api/meta')).json()) as Meta;
  const qs = new URLSearchParams(location.search);
  state.base = qs.get('base') || state.meta.base;
  state.head = qs.get('head') || state.meta.head;
  const from = qs.get('from');
  const to = qs.get('to');
  if (from && to) state.range = { from, to };
  const uncommitted = qs.get('uncommitted');
  if (uncommitted === '1' || uncommitted === 'true') state.showsUncommittedFromUrl = true;
  if (uncommitted === '0' || uncommitted === 'false') state.showsUncommittedFromUrl = false;

  $('#repo').textContent = state.meta.repo;
  $('#branches').innerHTML = state.meta.branches.map((b) => `<option value="${esc(b)}">`).join('');
  $<HTMLInputElement>('#base').value = state.base;
  $<HTMLInputElement>('#head').value = state.head;
  $<HTMLSelectElement>('#ctx').value = prefs.ctx;
  $<HTMLSelectElement>('#mode').value = prefs.mode;
  $<HTMLInputElement>('#ws').checked = prefs.ws;
  $<HTMLInputElement>('#wt').checked = showsUncommitted();
  syncViewButtons();
  startTracking(state.meta);
  bindEvents();
  await loadDiff();
}

init().catch((err: unknown) => {
  $('#files').innerHTML =
    `<p class="empty-state">Failed to start: ${esc(err instanceof Error ? err.message : String(err))}</p>`;
});
