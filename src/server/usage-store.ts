// Where recorded sessions live: ~/.margin/sessions/<session>.jsonl, one event per line.
// Kept outside any repo so one report can cover every repo you reviewed in.

import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { UsageBatch, UsageEvent } from '../shared/usage.ts';

const SESSION_ID = /^[0-9a-f-]{36}$/;
const MAX_EVENTS_PER_BATCH = 5000;

export const marginHome = (): string => process.env['MARGIN_HOME'] ?? path.join(os.homedir(), '.margin');
export const sessionsDir = (): string => path.join(marginHome(), 'sessions');
export const reportsDir = (): string => path.join(marginHome(), 'reports');

/** Save a report as ~/.margin/reports/report-<time>.md and return its path. */
export async function saveReport(markdown: string, dir = reportsDir()): Promise<string> {
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `report-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.md`);
  await writeFile(file, markdown);
  return file;
}

export interface Session {
  id: string;
  events: UsageEvent[];
}

/** Parse and check a batch from the page; throws on anything malformed. */
export function parseBatch(json: string): UsageBatch {
  const b = JSON.parse(json) as Partial<UsageBatch>;
  if (typeof b.session !== 'string' || !SESSION_ID.test(b.session)) throw new Error('bad session id');
  if (!Array.isArray(b.events) || b.events.length > MAX_EVENTS_PER_BATCH) throw new Error('bad events');
  for (const e of b.events) {
    if (!e || typeof e.t !== 'number' || typeof e.type !== 'string') throw new Error('bad event');
  }
  return { session: b.session, events: b.events };
}

export async function appendBatch(batch: UsageBatch, dir = sessionsDir()): Promise<void> {
  if (!batch.events.length) return;
  await mkdir(dir, { recursive: true });
  const lines = batch.events.map((e) => JSON.stringify(e)).join('\n') + '\n';
  await appendFile(path.join(dir, `${batch.session}.jsonl`), lines);
}

/** All recorded sessions, oldest first. Lines that fail to parse (a torn last write) are skipped. */
export async function readSessions(dir = sessionsDir()): Promise<Session[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  const sessions = await Promise.all(
    names
      .filter((n) => n.endsWith('.jsonl'))
      .map(async (name): Promise<Session> => {
        const events = (await readFile(path.join(dir, name), 'utf8'))
          .split('\n')
          .flatMap((line) => {
            try {
              return line ? [JSON.parse(line) as UsageEvent] : [];
            } catch {
              return [];
            }
          })
          .sort((a, b) => a.t - b.t);
        return { id: name.replace(/\.jsonl$/, ''), events };
      }),
  );
  const startedAt = (s: Session): string => String(s.events.find((e) => e.type === 'session-start')?.['at'] ?? '');
  return sessions.filter((s) => s.events.length).sort((a, b) => startedAt(a).localeCompare(startedAt(b)));
}
