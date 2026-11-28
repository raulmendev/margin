// Everyday usage stats (see src/shared/stats.ts for what is counted).
//
// The page sends counters to the local server, which appends them to
// ~/.margin/stats/<day>.jsonl. Once a day is over, its totals are sent to ANALYTICS_URL with a
// random install id, Margin's version and the OS, and the file is renamed <day>.sent.jsonl.
// Off with `margin analytics off`, MARGIN_ANALYTICS=0 or DO_NOT_TRACK=1.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { appendFile, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { addCounts, type Counts, isStatKey, type StatsBatch } from '../shared/stats.ts';
import { marginHome } from './usage-store.ts';

/** Where finished days are sent. Empty: nothing is sent, counters stay on this machine. */
const ANALYTICS_URL = '';
const KEEP_DAYS = 90;
const MAX_COUNT = 1_000_000;

export const statsDir = (): string => path.join(marginHome(), 'stats');
const configFile = (): string => path.join(marginHome(), 'config.json');
const uploadUrl = (): string => process.env['MARGIN_ANALYTICS_URL'] ?? ANALYTICS_URL;

interface Config {
  installId?: string;
  analytics?: boolean;
  /** The first-run notice about stats was printed. */
  noticeShown?: boolean;
}

async function readConfig(): Promise<Config> {
  try {
    return JSON.parse(await readFile(configFile(), 'utf8')) as Config;
  } catch {
    return {};
  }
}

async function writeConfig(change: Partial<Config>): Promise<Config> {
  const config = { ...(await readConfig()), ...change };
  await mkdir(marginHome(), { recursive: true });
  await writeFile(configFile(), JSON.stringify(config, null, 2) + '\n');
  return config;
}

/** Why stats are off, or null when they're on. */
export async function offBecause(): Promise<string | null> {
  if (process.env['DO_NOT_TRACK'] === '1') return 'DO_NOT_TRACK=1 is set';
  if (process.env['MARGIN_ANALYTICS'] === '0') return 'MARGIN_ANALYTICS=0 is set';
  if ((await readConfig()).analytics === false) return 'turned off with `margin analytics off`';
  return null;
}

export const analyticsOn = async (): Promise<boolean> => (await offBecause()) === null;

export const setAnalytics = (on: boolean): Promise<Config> => writeConfig({ analytics: on });

/** The one-time notice, printed the first time Margin runs with stats on. */
export async function firstRunNotice(): Promise<string | null> {
  if (!(await analyticsOn()) || (await readConfig()).noticeShown) return null;
  await writeConfig({ noticeShown: true });
  return (
    'margin: Margin counts which of its features you use (never code, file names, branches or notes) ' +
    'to learn what to improve.\n        See it with `margin analytics`; turn it off with `margin analytics off`.'
  );
}

/** Check a batch from the page: only known counter names with whole, sane values. */
export function parseStats(json: string): Counts {
  const { counts } = JSON.parse(json) as Partial<StatsBatch>;
  if (!counts || typeof counts !== 'object') throw new Error('bad stats');
  const clean: Counts = {};
  for (const [k, n] of Object.entries(counts)) {
    if (!isStatKey(k) || !Number.isInteger(n) || n < 0 || n > MAX_COUNT) throw new Error(`bad stat: ${k}`);
    clean[k] = n;
  }
  return clean;
}

/** Local date, so a day ends at the user's midnight. */
const today = (): string => new Date().toLocaleDateString('sv'); // sv formats as YYYY-MM-DD

/** One line per batch: appends from several Margin servers (one per repo) don't overwrite each other. */
export async function appendStats(counts: Counts, dir = statsDir()): Promise<void> {
  if (!Object.keys(counts).length) return;
  await mkdir(dir, { recursive: true });
  await appendFile(path.join(dir, `${today()}.jsonl`), JSON.stringify(counts) + '\n');
}

async function sumFile(file: string): Promise<Counts> {
  const total: Counts = {};
  for (const line of (await readFile(file, 'utf8')).split('\n')) {
    try {
      if (line) addCounts(total, JSON.parse(line) as Counts);
    } catch {
      // a torn last line: skip it
    }
  }
  return total;
}

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})(\.sent)?\.jsonl$/;

/** Totals per day, newest first, and whether each day was sent. */
export async function readStats(dir = statsDir()): Promise<{ day: string; sent: boolean; counts: Counts }[]> {
  const names = (await readdir(dir).catch(() => [] as string[]))
    .filter((n) => DAY_FILE.test(n))
    .sort()
    .reverse();
  return Promise.all(
    names.map(async (n) => {
      const [, day, sent] = DAY_FILE.exec(n)!;
      return { day: day!, sent: !!sent, counts: await sumFile(path.join(dir, n)) };
    }),
  );
}

/** Margin's version: package.json is one folder up when bundled in dist/, two from src/server/. */
function version(): string {
  for (const rel of ['../package.json', '../../package.json']) {
    try {
      return (JSON.parse(readFileSync(path.resolve(import.meta.dirname, rel), 'utf8')) as { version: string }).version;
    } catch {
      // not there: try the next
    }
  }
  return 'unknown';
}

/**
 * Send every finished day not sent yet, then drop days older than KEEP_DAYS. Quiet: a failed send
 * is tried again next time. Renaming the file first means two Margin servers never send a day twice.
 */
export async function uploadStats(dir = statsDir(), url = uploadUrl()): Promise<number> {
  if (!url || !(await analyticsOn())) return 0;
  // A random id, so days from one install can be told apart; not tied to the person or machine.
  let { installId } = await readConfig();
  installId ??= (await writeConfig({ installId: randomUUID() })).installId;
  let sent = 0;
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const day = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)?.[1];
    if (!day || day >= today()) continue;
    const sending = path.join(dir, `${day}.sending-${randomUUID()}`);
    try {
      await rename(path.join(dir, name), sending);
    } catch {
      continue; // another server took it
    }
    const body = {
      install: installId,
      version: version(),
      platform: process.platform,
      node: process.versions.node.split('.')[0],
      day,
      counts: await sumFile(sending),
    };
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(String(res.status));
      await rename(sending, path.join(dir, `${day}.sent.jsonl`));
      sent++;
    } catch {
      await rename(sending, path.join(dir, name)).catch(() => {});
    }
  }
  const oldest = new Date(Date.now() - KEEP_DAYS * 86_400_000).toLocaleDateString('sv');
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const day = DAY_FILE.exec(name)?.[1];
    if (day && day < oldest) await unlink(path.join(dir, name)).catch(() => {});
  }
  return sent;
}

/** What `margin analytics` prints: on or off and why, where data goes, and the totals kept here. */
export async function describeStats(): Promise<string> {
  const off = await offBecause();
  const url = uploadUrl();
  const days = await readStats();
  const total = days.reduce((t, d) => addCounts(t, d.counts), {} as Counts);
  const top = Object.entries(total)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `  ${k.padEnd(32)} ${n}`);
  return [
    `Usage stats are ${off ? `off (${off})` : 'on'}.`,
    url ? `Finished days are sent to ${url}.` : 'Nothing is sent anywhere yet: counters stay on this machine.',
    `Kept in ${statsDir()} (last ${KEEP_DAYS} days), ${days.length} day(s) so far:`,
    ...(top.length ? top : ['  (nothing counted yet)']),
    '',
    'Only these counters exist: see src/shared/stats.ts. Turn off with `margin analytics off`.',
  ].join('\n');
}
