import { describe, expect, it } from 'vitest';
import { isStatKey, statsFor } from './stats.ts';
import type { UsageEvent } from './usage.ts';

const SECRET = 'acme-secret/billing.ts';
const ev = (type: UsageEvent['type'], fields: Record<string, string | number | boolean> = {}): UsageEvent => ({
  t: 0,
  type,
  ...fields,
});

describe('statsFor', () => {
  it('turns events into fixed counters', () => {
    expect(statsFor(ev('viewed', { path: SECRET, viewed: true, via: 'checkbox' }))).toEqual({ 'viewed.checkbox': 1 });
    expect(statsFor(ev('expand', { path: SECRET, gap: 0, dir: 'down', lines: 20 }))).toEqual({
      'expand.down': 1,
      'expand.lines': 20,
    });
    expect(statsFor(ev('copy', { area: 'file-body', chars: 42 }))).toEqual({ 'copy.file-body': 1, 'copy.chars': 42 });
    expect(statsFor(ev('search', { q: SECRET, matches: 0 }))).toEqual({ search: 1, 'search.no-matches': 1 });
    expect(statsFor(ev('commits', { pick: 'range', via: 'menu' }))).toEqual({ 'commits.range': 1 });
    expect(statsFor(ev('note-resolve', { path: SECRET, side: 'new', resolved: true }))).toEqual({ 'note.resolve': 1 });
    expect(statsFor(ev('commits', { pick: SECRET, via: 'menu' }))).toEqual({});
  });

  it('counts clicks by area, dead clicks, and only Margin’s own control names', () => {
    expect(
      statsFor(ev('click', { target: 'act:viewed', area: 'file-header', interactive: true, selected: 0 })),
    ).toEqual({
      'click.file-header': 1,
      'click.target.act:viewed': 1,
    });
    expect(statsFor(ev('click', { target: 'td.code', area: 'file-body', interactive: false, selected: 0 }))).toEqual({
      'click.file-body': 1,
      'click.dead.file-body': 1,
    });
    // A button named by its text could carry a branch name: dropped.
    expect(statsFor(ev('click', { target: 'button:feature/login', area: 'toolbar', interactive: true }))).toEqual({
      'click.toolbar': 1,
    });
  });

  it('never lets a path, branch, search term or unknown value into a counter name', () => {
    const events: UsageEvent[] = [
      ev('session-start', { repo: SECRET, base: SECRET, head: SECRET }),
      ev('refs', { base: SECRET, head: SECRET, via: SECRET }),
      ev('setting', { name: SECRET, value: SECRET }),
      ev('setting', { name: 'ctx', value: SECRET }),
      ev('key', { key: SECRET, via: 'shortcut' }),
      ev('filter', { q: SECRET, shown: 3 }),
      ev('paste', { target: SECRET, chars: 3 }),
      ev('error', { message: SECRET, where: SECRET }),
      ev('diff-error', { message: SECRET }),
      ev('file-focus', { path: SECRET }),
      ev('click', { target: `#${SECRET}`, area: SECRET, interactive: true }),
      ev('copy-path', { path: SECRET }),
    ];
    for (const e of events) {
      for (const key of Object.keys(statsFor(e))) {
        expect(isStatKey(key)).toBe(true);
        expect(key).not.toContain('acme');
      }
    }
  });
});
