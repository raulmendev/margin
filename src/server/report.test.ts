import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { UsageEvent } from '../shared/usage.ts';
import { buildReport } from './report.ts';
import { appendBatch, parseBatch, readSessions } from './usage-store.ts';

const ev = (
  t: number,
  type: UsageEvent['type'],
  fields: Record<string, string | number | boolean> = {},
): UsageEvent => ({
  t,
  type,
  ...fields,
});

const SESSION = {
  id: '11111111-1111-1111-1111-111111111111',
  events: [
    ev(0, 'session-start', { at: '2026-11-27T10:00:00.000Z', repo: 'shop', base: 'main', head: 'feat/x' }),
    ev(800, 'diff-loaded', { base: 'main', head: 'feat/x', files: 4, add: 120, del: 30, ms: 2400 }),
    ev(1000, 'file-focus', { path: 'src/a.ts', add: 100, del: 20 }),
    ev(61_000, 'file-focus', { path: 'src/b.ts', add: 10, del: 5 }),
    ev(62_000, 'file-focus', { path: 'src/a.ts', add: 100, del: 20 }),
    ev(63_000, 'click', { target: 'act:viewed', area: 'file-header', interactive: true }),
    ev(63_300, 'click', { target: 'act:viewed', area: 'file-header', interactive: true }),
    ev(63_600, 'click', { target: 'act:viewed', area: 'file-header', interactive: true }),
    ev(64_000, 'click', { target: 'span.fpath', area: 'file-header', interactive: false }),
    ev(65_000, 'click', { target: 'span.fpath', area: 'file-header', interactive: false }),
    ev(66_000, 'viewed', { path: 'src/a.ts', viewed: true, via: 'checkbox' }),
    ev(67_000, 'search', { q: 'refund', matches: 0 }),
    ev(68_000, 'note-open', { side: 'new', path: 'src/a.ts', existing: false }),
    ev(69_000, 'note-cancel', { via: 'Escape' }),
    ev(70_000, 'visibility', { state: 'hidden' }),
    ev(670_000, 'visibility', { state: 'visible' }),
    ev(671_000, 'scroll', { top: 0, height: 9000, viewport: 900, file: 'src/a.ts' }),
    ev(671_750, 'scroll', { top: 4500, height: 9000, viewport: 900, file: 'src/c.ts' }),
    ev(672_000, 'key', { key: 'j', via: 'shortcut' }),
  ],
};

describe('buildReport', () => {
  const report = buildReport([SESSION], new Date('2026-11-27T12:00:00Z'));

  it('summarises the session and leaves hidden-tab time out of active time', () => {
    expect(report).toContain('| 2026-11-27 10:00 | shop | `main...feat/x` |');
    expect(report).not.toMatch(/1[01]\.\d min/); // the 10 hidden minutes don't count
  });

  it('lists used and never-used features', () => {
    expect(report).toMatch(/\| Search \| 1 \|/);
    expect(report).toMatch(/\*\*Never used:\*\*.*Split view/);
    expect(report).toMatch(/\| Mark viewed \| checkbox 1 \|/);
  });

  it('finds friction: rapid clicks, dead clicks, bounces, empty searches, cancelled notes, slow loads', () => {
    expect(report).toContain('`act:viewed (file-header)` ×1');
    expect(report).toContain('`span.fpath in file-header` ×2');
    expect(report).toContain('`src/a.ts` ×1');
    expect(report).toContain('`refund`');
    expect(report).toContain('cancelled:** 1 of 1');
    expect(report).toContain('2s for 4 files');
  });

  it('counts time per file and spots skimming', () => {
    expect(report).toMatch(/\| `src\/a.ts` \| 120 \| \d+s \|/);
    expect(report).toMatch(/100% of that faster than/);
  });

  it('writes a readable timeline, folding scrolling into one line', () => {
    expect(report).toMatch(/11:11 {2}scroll ↓ 5\.0 screens over 1s/);
    expect(report).toContain('0:01  diff-loaded base=main head=feat/x files=4');
  });

  it('counts clicks that select text as selections, not dead clicks', () => {
    const r = buildReport([
      {
        id: SESSION.id,
        events: [
          ev(0, 'session-start', { at: '2026-11-27T10:00:00.000Z', repo: 'shop' }),
          ev(1000, 'click', { target: 'td.code', area: 'file-body', interactive: false, selected: 42 }),
          ev(2000, 'click', { target: 'td.code', area: 'file-body', interactive: false, selected: 7 }),
        ],
      },
    ]);
    expect(r).toContain('**Selected text** (to copy or read closely): file-body ×2');
    expect(r).toMatch(/Clicks on things that do nothing\*\* \(2\+ times\): none/);
    expect(r).toContain('(selected 42 chars)');
  });

  it("doesn't call it coming back when several files were on screen at once", () => {
    const r = buildReport([
      {
        id: SESSION.id,
        events: [
          ev(0, 'session-start', { at: '2026-11-27T10:00:00.000Z', repo: 'shop' }),
          ev(1000, 'file-focus', { path: 'a.ts', onScreen: 3 }),
          ev(3000, 'file-focus', { path: 'b.ts', onScreen: 3 }),
          ev(5000, 'file-focus', { path: 'a.ts', onScreen: 3 }),
        ],
      },
    ]);
    expect(r).toMatch(/Came straight back to a file\*\* \(A→B→A within 30s\): none/);
  });

  it('says what to do when nothing has been recorded', () => {
    expect(buildReport([])).toContain('No sessions recorded yet');
  });
});

describe('usage store', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'margin-usage-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('appends batches per session and reads them back in order', async () => {
    await appendBatch({ session: SESSION.id, events: SESSION.events.slice(2) }, dir);
    await appendBatch({ session: SESSION.id, events: SESSION.events.slice(0, 2) }, dir);
    const [read] = await readSessions(dir);
    expect(read!.events).toEqual(SESSION.events);
  });

  it('rejects malformed batches', () => {
    expect(() => parseBatch(JSON.stringify({ session: '../../etc', events: [] }))).toThrow();
    expect(() => parseBatch(JSON.stringify({ session: SESSION.id, events: [{ nope: 1 }] }))).toThrow();
  });
});
