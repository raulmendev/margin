import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appendStats, offBecause, parseStats, readStats, setAnalytics, uploadStats } from './analytics.ts';

const yesterday = new Date(Date.now() - 86_400_000).toLocaleDateString('sv');
const home = mkdtempSync(path.join(tmpdir(), 'margin-home-'));
process.env['MARGIN_HOME'] = home;
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('parseStats', () => {
  it('accepts known counters and rejects anything else', () => {
    expect(parseStats('{"counts":{"viewed.x":2,"click.target.#swap":1}}')).toEqual({
      'viewed.x': 2,
      'click.target.#swap': 1,
    });
    expect(() => parseStats('{"counts":{"repo.acme":1}}')).toThrow();
    expect(() => parseStats('{"counts":{"viewed.x":-1}}')).toThrow();
    expect(() => parseStats('{"counts":{"viewed.x":"2"}}')).toThrow();
  });
});

describe('storing and sending', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(home, 'stats-'));
    delete process.env['MARGIN_ANALYTICS'];
    delete process.env['DO_NOT_TRACK'];
  });

  it('adds up batches per day', async () => {
    await appendStats({ 'viewed.x': 1 }, dir);
    await appendStats({ 'viewed.x': 2, help: 1 }, dir);
    const [day] = await readStats(dir);
    expect(day!.counts).toEqual({ 'viewed.x': 3, help: 1 });
    expect(day!.sent).toBe(false);
  });

  it('sends finished days once, with no names, then marks them sent', async () => {
    writeFileSync(path.join(dir, `${yesterday}.jsonl`), '{"help":1}\n{"help":2}\n');
    await appendStats({ search: 1 }, dir); // today: not finished, not sent
    const received: unknown[] = [];
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        received.push(JSON.parse(body));
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    expect(await uploadStats(dir, url)).toBe(1);
    expect(await uploadStats(dir, url)).toBe(0);
    server.close();
    expect(received).toEqual([
      expect.objectContaining({ day: yesterday, counts: { help: 3 }, install: expect.any(String) }),
    ]);
    expect(Object.keys(received[0] as object).sort()).toEqual([
      'counts',
      'day',
      'install',
      'node',
      'platform',
      'version',
    ]);
    expect(existsSync(path.join(dir, `${yesterday}.sent.jsonl`))).toBe(true);
  });

  it('drops days older than 90', async () => {
    writeFileSync(path.join(dir, '2020-01-02.sent.jsonl'), '{"help":1}\n');
    await uploadStats(dir, 'http://127.0.0.1:9/');
    expect(existsSync(path.join(dir, '2020-01-02.sent.jsonl'))).toBe(false);
  });

  it('can be turned off, and then sends nothing', async () => {
    writeFileSync(path.join(dir, '2020-01-03.jsonl'), '{"help":1}\n');
    await setAnalytics(false);
    expect(await offBecause()).toMatch(/margin analytics off/);
    expect(await uploadStats(dir, 'http://127.0.0.1:9/')).toBe(0);
    await setAnalytics(true);
    process.env['DO_NOT_TRACK'] = '1';
    expect(await offBecause()).toMatch(/DO_NOT_TRACK/);
  });
});
