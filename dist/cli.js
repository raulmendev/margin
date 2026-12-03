#!/usr/bin/env node

// src/server/cli.ts
import { execFile as execFile3 } from "node:child_process";
import { existsSync } from "node:fs";
import http from "node:http";
import os2 from "node:os";
import path6 from "node:path";
import { parseArgs } from "node:util";

// src/server/analytics.ts
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { appendFile as appendFile2, mkdir as mkdir2, readdir as readdir2, readFile as readFile2, rename, unlink, writeFile as writeFile2 } from "node:fs/promises";
import path2 from "node:path";

// src/shared/stats.ts
var AREAS = [
  "toolbar",
  "sidebar",
  "file-header",
  "note-editor",
  "note",
  "file-body",
  "dialog",
  "branch-picker",
  "page"
];
var PASTE_TARGETS = ["note-editor", "summary", "search", "filter", "branch", "other"];
var SHORTCUTS = ["j", "k", "x", "o", "v", "/", "f", "N", "?", "c", "[", "]", "r", "Enter", "Shift+Enter"];
var SETTINGS = {
  ctx: ["3", "10", "full"],
  mode: ["pr", "tips"],
  ws: ["true", "false"],
  wt: ["true", "false"]
};
var STAT_KEYS = /* @__PURE__ */ new Set([
  "sessions",
  "minutes.active",
  "diffs.loaded",
  "diffs.files",
  "diffs.with-uncommitted",
  "diffs.slow",
  "diffs.failed",
  "refresh",
  "refresh.unviewed",
  "refresh.clicked",
  "refresh.clicked-pending",
  "errors",
  "branch-picker",
  ...["input", "swap", "picker"].map((v) => `refs.${v}`),
  ...["all", "one", "range"].map((v) => `commits.${v}`),
  ...Object.entries(SETTINGS).flatMap(([name, values2]) => values2.map((v) => `setting.${name}.${v}`)),
  "view.unified",
  "view.split",
  "collapse.click",
  "collapse.o",
  "collapse-all",
  "expand-all",
  "viewed.checkbox",
  "viewed.x",
  "unviewed",
  "show-big",
  ...["down", "up", "all"].map((v) => `expand.${v}`),
  "expand.lines",
  "filter",
  "search",
  "search.no-matches",
  "search-step",
  ...SHORTCUTS.map((k) => `key.${k}`),
  "note.open-line",
  "note.open-file",
  "note.add",
  "note.edit",
  "note.delete",
  "note.cancel",
  "note.resolve",
  "note.unresolve",
  "note.chars",
  "notes-dialog",
  "notes-export.copy",
  "notes-export.download",
  "notes-clear",
  "copy-path",
  "help",
  "files.focused",
  ...AREAS.flatMap((a) => [`click.${a}`, `click.dead.${a}`, `copy.${a}`]),
  "copy.chars",
  ...PASTE_TARGETS.map((t) => `paste.${t}`),
  "paste.chars"
]);
var CLICK_TARGET = /^click\.target\.(act:[a-z-]{1,24}|#[A-Za-z]{1,24}|view:(unified|split)|line-number|tree-file|tree-folder|resolved-note|picker-branch|commit)$/;
var isStatKey = (key) => STAT_KEYS.has(key) || CLICK_TARGET.test(key);
function addCounts(into, more) {
  for (const [k, n] of Object.entries(more)) into[k] = (into[k] ?? 0) + n;
  return into;
}

// src/server/usage-store.ts
import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
var SESSION_ID = /^[0-9a-f-]{36}$/;
var MAX_EVENTS_PER_BATCH = 5e3;
var marginHome = () => process.env["MARGIN_HOME"] ?? path.join(os.homedir(), ".margin");
var sessionsDir = () => path.join(marginHome(), "sessions");
var reportsDir = () => path.join(marginHome(), "reports");
async function saveReport(markdown, dir = reportsDir()) {
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `report-${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-").slice(0, 19)}.md`);
  await writeFile(file, markdown);
  return file;
}
function parseBatch(json) {
  const b = JSON.parse(json);
  if (typeof b.session !== "string" || !SESSION_ID.test(b.session)) throw new Error("bad session id");
  if (!Array.isArray(b.events) || b.events.length > MAX_EVENTS_PER_BATCH) throw new Error("bad events");
  for (const e of b.events) {
    if (!e || typeof e.t !== "number" || typeof e.type !== "string") throw new Error("bad event");
  }
  return { session: b.session, events: b.events };
}
async function appendBatch(batch, dir = sessionsDir()) {
  if (!batch.events.length) return;
  await mkdir(dir, { recursive: true });
  const lines = batch.events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  await appendFile(path.join(dir, `${batch.session}.jsonl`), lines);
}
async function readSessions(dir = sessionsDir()) {
  const names = await readdir(dir).catch(() => []);
  const sessions = await Promise.all(
    names.filter((n) => n.endsWith(".jsonl")).map(async (name) => {
      const events = (await readFile(path.join(dir, name), "utf8")).split("\n").flatMap((line) => {
        try {
          return line ? [JSON.parse(line)] : [];
        } catch {
          return [];
        }
      }).sort((a, b) => a.t - b.t);
      return { id: name.replace(/\.jsonl$/, ""), events };
    })
  );
  const startedAt = (s) => String(s.events.find((e) => e.type === "session-start")?.["at"] ?? "");
  return sessions.filter((s) => s.events.length).sort((a, b) => startedAt(a).localeCompare(startedAt(b)));
}

// src/server/analytics.ts
var ANALYTICS_URL = "";
var KEEP_DAYS = 90;
var MAX_COUNT = 1e6;
var statsDir = () => path2.join(marginHome(), "stats");
var configFile = () => path2.join(marginHome(), "config.json");
var uploadUrl = () => process.env["MARGIN_ANALYTICS_URL"] ?? ANALYTICS_URL;
async function readConfig() {
  try {
    return JSON.parse(await readFile2(configFile(), "utf8"));
  } catch {
    return {};
  }
}
async function writeConfig(change) {
  const config = { ...await readConfig(), ...change };
  await mkdir2(marginHome(), { recursive: true });
  await writeFile2(configFile(), JSON.stringify(config, null, 2) + "\n");
  return config;
}
async function offBecause() {
  if (process.env["DO_NOT_TRACK"] === "1") return "DO_NOT_TRACK=1 is set";
  if (process.env["MARGIN_ANALYTICS"] === "0") return "MARGIN_ANALYTICS=0 is set";
  if ((await readConfig()).analytics === false) return "turned off with `margin analytics off`";
  return null;
}
var analyticsOn = async () => await offBecause() === null;
var setAnalytics = (on) => writeConfig({ analytics: on });
async function firstRunNotice() {
  if (!await analyticsOn() || (await readConfig()).noticeShown) return null;
  await writeConfig({ noticeShown: true });
  return "margin: Margin counts which of its features you use (never code, file names, branches or notes) to learn what to improve.\n        See it with `margin analytics`; turn it off with `margin analytics off`.";
}
function parseStats(json) {
  const { counts } = JSON.parse(json);
  if (!counts || typeof counts !== "object") throw new Error("bad stats");
  const clean = {};
  for (const [k, n] of Object.entries(counts)) {
    if (!isStatKey(k) || !Number.isInteger(n) || n < 0 || n > MAX_COUNT) throw new Error(`bad stat: ${k}`);
    clean[k] = n;
  }
  return clean;
}
var today = () => (/* @__PURE__ */ new Date()).toLocaleDateString("sv");
async function appendStats(counts, dir = statsDir()) {
  if (!Object.keys(counts).length) return;
  await mkdir2(dir, { recursive: true });
  await appendFile2(path2.join(dir, `${today()}.jsonl`), JSON.stringify(counts) + "\n");
}
async function sumFile(file) {
  const total = {};
  for (const line of (await readFile2(file, "utf8")).split("\n")) {
    try {
      if (line) addCounts(total, JSON.parse(line));
    } catch {
    }
  }
  return total;
}
var DAY_FILE = /^(\d{4}-\d{2}-\d{2})(\.sent)?\.jsonl$/;
async function readStats(dir = statsDir()) {
  const names = (await readdir2(dir).catch(() => [])).filter((n) => DAY_FILE.test(n)).sort().reverse();
  return Promise.all(
    names.map(async (n) => {
      const [, day, sent] = DAY_FILE.exec(n);
      return { day, sent: !!sent, counts: await sumFile(path2.join(dir, n)) };
    })
  );
}
function version() {
  for (const rel of ["../package.json", "../../package.json"]) {
    try {
      return JSON.parse(readFileSync(path2.resolve(import.meta.dirname, rel), "utf8")).version;
    } catch {
    }
  }
  return "unknown";
}
async function uploadStats(dir = statsDir(), url = uploadUrl()) {
  if (!url || !await analyticsOn()) return 0;
  let { installId } = await readConfig();
  installId ??= (await writeConfig({ installId: randomUUID() })).installId;
  let sent = 0;
  for (const name of await readdir2(dir).catch(() => [])) {
    const day = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)?.[1];
    if (!day || day >= today()) continue;
    const sending = path2.join(dir, `${day}.sending-${randomUUID()}`);
    try {
      await rename(path2.join(dir, name), sending);
    } catch {
      continue;
    }
    const body = {
      install: installId,
      version: version(),
      platform: process.platform,
      node: process.versions.node.split(".")[0],
      day,
      counts: await sumFile(sending)
    };
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5e3)
      });
      if (!res.ok) throw new Error(String(res.status));
      await rename(sending, path2.join(dir, `${day}.sent.jsonl`));
      sent++;
    } catch {
      await rename(sending, path2.join(dir, name)).catch(() => {
      });
    }
  }
  const oldest = new Date(Date.now() - KEEP_DAYS * 864e5).toLocaleDateString("sv");
  for (const name of await readdir2(dir).catch(() => [])) {
    const day = DAY_FILE.exec(name)?.[1];
    if (day && day < oldest) await unlink(path2.join(dir, name)).catch(() => {
    });
  }
  return sent;
}
async function describeStats() {
  const off = await offBecause();
  const url = uploadUrl();
  const days = await readStats();
  const total = days.reduce((t, d) => addCounts(t, d.counts), {});
  const top = Object.entries(total).sort((a, b) => b[1] - a[1]).map(([k, n]) => `  ${k.padEnd(32)} ${n}`);
  return [
    `Usage stats are ${off ? `off (${off})` : "on"}.`,
    url ? `Finished days are sent to ${url}.` : "Nothing is sent anywhere yet: counters stay on this machine.",
    `Kept in ${statsDir()} (last ${KEEP_DAYS} days), ${days.length} day(s) so far:`,
    ...top.length ? top : ["  (nothing counted yet)"],
    "",
    "Only these counters exist: see src/shared/stats.ts. Turn off with `margin analytics off`."
  ].join("\n");
}

// src/server/git.ts
import { execFile } from "node:child_process";
import { readFile as readFile3, realpath, stat } from "node:fs/promises";
import path3 from "node:path";
var MAX_BUFFER = 512 * 1024 * 1024;
var BASE_GUESSES = ["main", "master", "develop", "origin/main", "origin/master"];
function git(args, cwd2) {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd: cwd2, maxBuffer: MAX_BUFFER }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim()));
      else resolve(stdout);
    });
  });
}
function isSafeRef(ref) {
  return typeof ref === "string" && ref.length > 0 && !ref.startsWith("-") && !/[\s\0]/.test(ref);
}
async function refExists(ref, cwd2) {
  try {
    await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], cwd2);
    return true;
  } catch {
    return false;
  }
}
async function isValidRef(ref, cwd2) {
  return isSafeRef(ref) && refExists(ref, cwd2);
}
async function repoRoot(cwd2) {
  try {
    return (await git(["rev-parse", "--show-toplevel"], cwd2)).trim();
  } catch {
    return null;
  }
}
async function currentBranch(root2) {
  return (await git(["branch", "--show-current"], root2)).trim() || "HEAD";
}
async function guessBase(root2) {
  const found = await Promise.all(BASE_GUESSES.map((ref) => refExists(ref, root2)));
  return BASE_GUESSES[found.indexOf(true)];
}
async function listBranches(root2) {
  const out = await git(
    ["for-each-ref", "--sort=-committerdate", "--format=%(refname)", "refs/heads", "refs/remotes"],
    root2
  );
  const refs = out.split("\n").filter((r) => r && !r.endsWith("/HEAD"));
  const locals = new Set(refs.filter((r) => r.startsWith("refs/heads/")).map((r) => r.slice("refs/heads/".length)));
  const branches = refs.map((r) => r.replace(/^refs\/(heads|remotes)\//, ""));
  const remoteCopies = refs.filter((r) => r.startsWith("refs/remotes/")).map((r) => r.slice("refs/remotes/".length)).filter((b) => locals.has(b.slice(b.indexOf("/") + 1)));
  return { branches, remoteCopies };
}
var MAX_COMMITS = 300;
async function listCommits(root2, base2, head2) {
  const out = await git(
    [
      "log",
      "--no-color",
      `--max-count=${MAX_COMMITS + 1}`,
      "--format=%H%x1f%h%x1f%an%x1f%ct%x1f%P%x1f%s%x1e",
      `${base2}..${head2}`,
      "--"
    ],
    root2
  );
  const rows = out.split("").map((r) => r.replace(/^\n/, "")).filter(Boolean);
  const commits = rows.slice(0, MAX_COMMITS).map((row) => {
    const [sha = "", short = "", author = "", date = "0", parents = "", subject = ""] = row.split("");
    return { sha, short, subject, author, date: Number(date), merge: parents.trim().includes(" ") };
  });
  return { commits: commits.reverse(), truncated: rows.length > MAX_COMMITS };
}
async function parentOf(root2, from) {
  try {
    return (await git(["rev-parse", "--verify", "--quiet", `${from}^`], root2)).trim();
  } catch {
    return (await git(["hash-object", "-t", "tree", "/dev/null"], root2)).trim();
  }
}
var MAX_FILE_BYTES = 8 * 1024 * 1024;
function fileAt(root2, ref, filePath) {
  if (!filePath || filePath.includes("\0")) return Promise.reject(new Error("bad path"));
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["cat-file", "blob", `${ref}:${filePath}`],
      { cwd: root2, maxBuffer: MAX_FILE_BYTES },
      (err, stdout, stderr) => {
        if (err) reject(new Error((stderr || err.message).trim()));
        else resolve(stdout);
      }
    );
  });
}
async function fileOnDisk(root2, filePath) {
  if (!filePath || filePath.includes("\0")) throw new Error("bad path");
  const [realRoot, real] = await Promise.all([realpath(root2), realpath(path3.resolve(root2, filePath))]);
  if (!real.startsWith(realRoot + path3.sep)) throw new Error("bad path");
  if ((await stat(real)).size > MAX_FILE_BYTES) throw new Error("file too large");
  return readFile3(real, "utf8");
}
async function isCheckedOut(root2, head2) {
  return head2 === "HEAD" || head2 === await currentBranch(root2);
}
var MAX_UNTRACKED = 300;
var MAX_UNTRACKED_BYTES = 1024 * 1024;
async function untrackedFiles(root2) {
  const out = await git(["ls-files", "--others", "--exclude-standard", "-z"], root2);
  const files = out.split("\0").filter((f) => f && !f.endsWith("/"));
  const sizes = await mapLimit(
    files,
    16,
    (f) => stat(path3.join(root2, f)).then(
      (s) => s.size,
      () => 0
    )
  );
  const shown = [];
  const skipped = [];
  files.forEach((f, i) => (shown.length < MAX_UNTRACKED && sizes[i] <= MAX_UNTRACKED_BYTES ? shown : skipped).push(f));
  return { shown, skipped };
}
async function uncommittedPaths(root2) {
  const [changed, untracked] = await Promise.all([
    git(["diff", "--name-only", "-z", "HEAD", "--"], root2),
    untrackedFiles(root2)
  ]);
  return { paths: [...changed.split("\0").filter(Boolean), ...untracked.shown], skipped: untracked.skipped };
}
async function diff(root2, o) {
  const args = ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "-M", `-U${o.context}`];
  if (o.ignoreWhitespace) args.push("-w");
  if (o.commits) return git([...args, await parentOf(root2, o.commits.from), o.commits.to, "--"], root2);
  if (!o.worktree) return git([...args, `${o.base}${o.mode === "tips" ? ".." : "..."}${o.head}`, "--"], root2);
  const [tracked, added] = await Promise.all([
    git([...args, ...o.mode === "tips" ? [] : ["--merge-base"], o.base, "--"], root2),
    untrackedFiles(root2).then(({ shown }) => mapLimit(shown, 8, (file) => diffNew(root2, args, file)))
  ]);
  return [tracked, ...added].join("");
}
function diffNew(root2, args, file) {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      [...args, "--no-index", "--", "/dev/null", file],
      { cwd: root2, maxBuffer: MAX_BUFFER },
      (err, stdout, stderr) => {
        if (err && err.code !== 1) reject(new Error((stderr || err.message).trim()));
        else resolve(stdout);
      }
    );
  });
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// src/server/pr.ts
import { execFile as execFile2 } from "node:child_process";
function gh(args, cwd2) {
  return new Promise((resolve, reject) => {
    execFile2("gh", args, { cwd: cwd2 }, (err, stdout, stderr) => {
      if (err?.code === "ENOENT") {
        reject(new Error("`margin pr` needs the GitHub CLI (gh): https://cli.github.com"));
      } else if (err) reject(new Error((stderr || err.message).trim()));
      else resolve(stdout);
    });
  });
}
async function prRefs(root2, pr) {
  const fields = "number,title,baseRefName,headRefName,headRefOid,isCrossRepository";
  const info = JSON.parse(await gh(["pr", "view", pr, "--json", fields], root2));
  const remotes = (await git(["remote"], root2)).split("\n").filter(Boolean);
  const remote = remotes.includes("origin") ? "origin" : remotes[0];
  if (!remote) throw new Error("this repository has no remote to fetch the pull request from");
  if (info.isCrossRepository) {
    await git(["fetch", "--quiet", remote, info.baseRefName, `pull/${info.number}/head`], root2);
    return { base: `${remote}/${info.baseRefName}`, head: info.headRefOid, title: info.title };
  }
  await git(["fetch", "--quiet", remote, info.baseRefName, info.headRefName], root2);
  return { base: `${remote}/${info.baseRefName}`, head: `${remote}/${info.headRefName}`, title: info.title };
}

// src/server/report.ts
var IDLE_GAP_MS = 12e4;
var RAGE_WINDOW_MS = 1200;
var RAGE_CLICKS = 3;
var BOUNCE_WINDOW_MS = 3e4;
var BOUNCE_MIN_STAY_MS = 1e3;
var SKIM_SPEED = 2;
var SLOW_LOAD_MS = 1500;
var TIMELINE_LIMIT = 200;
var FEATURES = [
  ["Split view", (e) => e.type === "view" && e["view"] === "split"],
  ["Search", (e) => e.type === "search"],
  ["Search next/previous", (e) => e.type === "search-step"],
  ["File filter", (e) => e.type === "filter"],
  ["Line note", (e) => e.type === "note-save" && e["action"] === "add" && e["side"] !== "file"],
  ["File note", (e) => e.type === "note-save" && e["action"] === "add" && e["side"] === "file"],
  ["Edit a note", (e) => e.type === "note-save" && e["action"] === "edit"],
  ["Resolve a note", (e) => e.type === "note-resolve" && e["resolved"] === true],
  ["Notes dialog", (e) => e.type === "notes-dialog"],
  ["Copy notes as Markdown", (e) => e.type === "notes-export" && e["how"] === "copy"],
  ["Download notes", (e) => e.type === "notes-export" && e["how"] === "download"],
  ["Mark file viewed", (e) => e.type === "viewed" && e["viewed"] === true],
  ["Collapse one file", (e) => e.type === "collapse"],
  ["Collapse/expand all", (e) => e.type === "collapse-all"],
  ["Show a large diff", (e) => e.type === "show-big"],
  ["Show more context (imports, hidden lines)", (e) => e.type === "expand"],
  ["Change context lines", (e) => e.type === "setting" && e["name"] === "ctx"],
  ["Compare mode (tips)", (e) => e.type === "setting" && e["name"] === "mode"],
  ["Hide whitespace", (e) => e.type === "setting" && e["name"] === "ws"],
  ["Turn uncommitted changes off/on", (e) => e.type === "setting" && e["name"] === "wt"],
  ["Switch branches in the page", (e) => e.type === "refs"],
  ["Pick one commit", (e) => e.type === "commits" && e["pick"] === "one"],
  ["Pick a range of commits", (e) => e.type === "commits" && e["pick"] === "range"],
  ["Copy path", (e) => e.type === "copy-path"],
  ["Shortcut help", (e) => e.type === "help"],
  ...["j", "k", "x", "o", "v", "/", "f", "N", "c", "[", "]"].map((k) => [
    `Shortcut ${k}`,
    (e) => e.type === "key" && e["key"] === k
  ])
];
var str = (v) => v === void 0 || v === null ? "" : String(v);
var num = (v) => typeof v === "number" ? v : 0;
var mmss = (ms) => {
  const s = Math.round(ms / 1e3);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
var secs = (ms) => `${Math.round(ms / 1e3)}s`;
var minutes = (ms) => ms < 6e4 ? secs(ms) : `${(ms / 6e4).toFixed(1)} min`;
var pct = (a, b) => b ? `${Math.round(a / b * 100)}%` : "\u2013";
var median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
var table = (head2, rows) => rows.length ? [
  `| ${head2.join(" | ")} |`,
  `|${head2.map(() => "---").join("|")}|`,
  ...rows.map((r) => `| ${r.join(" | ")} |`)
].join("\n") : "_none_";
var code = (s) => `\`${str(s).replaceAll("`", "'").replaceAll("|", "\\|")}\``;
function activeTime(events, from, to) {
  let total = 0;
  let hidden = false;
  let prev = from;
  for (const e of events) {
    if (e.t <= from) {
      if (e.type === "visibility") hidden = e["state"] === "hidden";
      continue;
    }
    const at = Math.min(e.t, to);
    if (!hidden) total += Math.min(at - prev, IDLE_GAP_MS);
    prev = at;
    if (e.t >= to) break;
    if (e.type === "visibility") hidden = e["state"] === "hidden";
  }
  if (prev < to && !hidden) total += Math.min(to - prev, IDLE_GAP_MS);
  return total;
}
function summarize(s) {
  const ev = s.events;
  const start = ev.find((e) => e.type === "session-start");
  const end = ev.at(-1).t;
  const focus = ev.filter((e) => e.type === "file-focus");
  const dwells = focus.map((e, k) => ({
    path: str(e["path"]),
    changed: num(e["add"]) + num(e["del"]),
    ms: activeTime(ev, e.t, focus[k + 1]?.t ?? end)
  }));
  const loads = ev.filter((e) => e.type === "diff-loaded");
  const counts = {};
  for (const e of ev) counts[e.type] = (counts[e.type] ?? 0) + 1;
  return {
    s,
    at: str(start?.["at"]),
    repo: str(start?.["repo"]),
    pairs: [...new Set(loads.map((e) => `${str(e["base"])}...${str(e["head"])}`))],
    active: activeTime(ev, 0, end),
    filesInDiff: Math.max(0, ...loads.map((e) => num(e["files"]))),
    dwells,
    counts
  };
}
function rageClicks(sessions) {
  const found = /* @__PURE__ */ new Map();
  for (const { events } of sessions) {
    const clicks = events.filter((e) => e.type === "click");
    for (let i = 0; i + RAGE_CLICKS - 1 < clicks.length; i++) {
      const run = clicks.slice(i, i + RAGE_CLICKS);
      const same = run.every((c) => c["target"] === run[0]["target"]);
      if (same && run.at(-1).t - run[0].t <= RAGE_WINDOW_MS) {
        const key = `${str(run[0]["target"])} (${str(run[0]["area"])})`;
        found.set(key, (found.get(key) ?? 0) + 1);
        i += RAGE_CLICKS - 1;
      }
    }
  }
  return found;
}
function bounces(sessions) {
  const found = /* @__PURE__ */ new Map();
  for (const { events } of sessions) {
    const focus = events.filter((e) => e.type === "file-focus");
    for (let i = 2; i < focus.length; i++) {
      const [a, b, c] = [focus[i - 2], focus[i - 1], focus[i]];
      const stay = c.t - b.t;
      const crowded = num(b["onScreen"]) > 1 || num(c["onScreen"]) > 1;
      if (!crowded && a["path"] === c["path"] && a["path"] !== b["path"] && stay >= BOUNCE_MIN_STAY_MS && stay <= BOUNCE_WINDOW_MS) {
        const key = str(a["path"]);
        found.set(key, (found.get(key) ?? 0) + 1);
      }
    }
  }
  return found;
}
function scrolling(sessions) {
  let screens = 0;
  let skimmedScreens = 0;
  for (const { events } of sessions) {
    const samples = events.filter((e) => e.type === "scroll");
    for (let i = 1; i < samples.length; i++) {
      const [a, b] = [samples[i - 1], samples[i]];
      const viewport = num(b["viewport"]) || 1;
      const moved = Math.abs(num(b["top"]) - num(a["top"])) / viewport;
      const seconds = Math.max((b.t - a.t) / 1e3, 1e-3);
      if (b.t - a.t > 5e3) continue;
      screens += moved;
      if (moved / seconds > SKIM_SPEED) skimmedScreens += moved;
    }
  }
  return { screens, skimmedScreens };
}
function countBy(events, key) {
  const m = /* @__PURE__ */ new Map();
  for (const e of events) m.set(key(e), (m.get(key(e)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
}
function timeline(s) {
  const out = [];
  const ev = s.events;
  for (let i = 0; i < ev.length && out.length < TIMELINE_LIMIT; i++) {
    const e = ev[i];
    if (e.type === "scroll" || e.type === "file-focus") {
      let j = i;
      const files = [];
      while (j < ev.length && (ev[j].type === "scroll" || ev[j].type === "file-focus")) {
        if (ev[j].type === "file-focus") files.push(str(ev[j]["path"]).split("/").pop());
        j++;
      }
      const samples = ev.slice(i, j).filter((x) => x.type === "scroll");
      if (samples.length < 2) {
        for (const x of ev.slice(i, j).filter((x2) => x2.type === "file-focus")) {
          out.push(`${mmss(x.t)}  file-focus ${str(x["path"])} (+${num(x["add"])} \u2212${num(x["del"])})`);
        }
        i = j - 1;
        continue;
      }
      const vp = num(samples[0]?.["viewport"]) || 1;
      const dist = samples.length > 1 ? (num(samples.at(-1)["top"]) - num(samples[0]["top"])) / vp : 0;
      const dir = dist >= 0 ? "\u2193" : "\u2191";
      const passed = files.length ? `, through ${files.length} file(s): ${files.slice(0, 6).join(", ")}${files.length > 6 ? ", \u2026" : ""}` : "";
      out.push(
        `${mmss(e.t)}  scroll ${dir} ${Math.abs(dist).toFixed(1)} screens over ${secs(ev[j - 1].t - e.t)}${passed}`
      );
      i = j - 1;
      continue;
    }
    const { t, type, ...rest } = e;
    if (type === "click") {
      const how = num(rest["selected"]) ? ` (selected ${num(rest["selected"])} chars)` : rest["interactive"] ? "" : " (not clickable)";
      out.push(`${mmss(t)}  click ${str(rest["target"])} [${str(rest["area"])}]${how}`);
      continue;
    }
    const detail = Object.entries(rest).filter(([k]) => k !== "at").map(([k, v]) => `${k}=${str(v)}`).join(" ");
    out.push(`${mmss(t)}  ${type}${detail ? ` ${detail}` : ""}`);
  }
  if (out.length >= TIMELINE_LIMIT)
    out.push(`\u2026 (${ev.length} events in total; timeline cut at ${TIMELINE_LIMIT} lines)`);
  return out;
}
function buildReport(sessions, generatedAt = /* @__PURE__ */ new Date()) {
  const all = sessions.flatMap((s) => s.events);
  const sums = sessions.map(summarize);
  const out = [];
  const add = (...lines) => void out.push(...lines);
  add(
    "# Margin usage report",
    "",
    `Generated ${generatedAt.toISOString()} from ${sessions.length} recorded session(s).`,
    "",
    "> Recorded with `margin --record`. Times are *active* time: pauses over 2 minutes and time with the tab",
    "> hidden are left out. Events cover actions, paths and search terms, never code or note text.",
    ""
  );
  if (!sessions.length) {
    add("No sessions recorded yet. Start Margin with `margin --record`, review something, then run `margin report`.");
    return out.join("\n") + "\n";
  }
  add(
    "## Sessions",
    "",
    table(
      [
        "Started",
        "Repo",
        "Compared",
        "Active",
        "Files in diff",
        "Files looked at",
        "Marked viewed",
        "Notes added",
        "Searches"
      ],
      sums.map((x) => [
        x.at.replace("T", " ").slice(0, 16),
        x.repo,
        x.pairs.map(code).join("<br>") || "\u2013",
        minutes(x.active),
        x.filesInDiff,
        `${new Set(x.dwells.map((d) => d.path)).size} (${pct(new Set(x.dwells.map((d) => d.path)).size, x.filesInDiff)})`,
        x.s.events.filter((e) => e.type === "viewed" && e["viewed"] === true).length,
        x.s.events.filter((e) => e.type === "note-save" && e["action"] === "add").length,
        x.counts["search"] ?? 0
      ])
    ),
    ""
  );
  const used = FEATURES.map(([label2, test]) => [label2, all.filter(test).length]);
  add(
    "## Feature use",
    "",
    table(
      ["Feature", "Times"],
      used.filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([l, n]) => [l, n])
    ),
    "",
    `**Never used:** ${used.filter(([, n]) => !n).map(([l]) => l).join(", ") || "nothing \u2014 everything was used at least once"}.`,
    ""
  );
  const via = (type) => countBy(
    all.filter((e) => e.type === type),
    (e) => str(e["via"]) || "unknown"
  ).map(([k, n]) => `${k} ${n}`).join(", ") || "\u2013";
  const keyNext = all.filter((e) => e.type === "key" && (e["key"] === "j" || e["key"] === "k")).length;
  const treeClicks = all.filter((e) => e.type === "click" && e["target"] === "tree-file").length;
  const stepKeys = all.filter((e) => e.type === "key" && e["via"] === "search").length;
  const stepClicks = all.filter(
    (e) => e.type === "click" && (e["target"] === "#qnext" || e["target"] === "#qprev")
  ).length;
  add(
    "### Keyboard or mouse",
    "",
    table(
      ["Action", "How"],
      [
        ["Move between files", `j/k ${keyNext}, sidebar clicks ${treeClicks}, plus scrolling`],
        ["Mark viewed", via("viewed")],
        ["Collapse a file", via("collapse")],
        ["Next/previous match", `Enter ${stepKeys}, arrow buttons ${stepClicks}`],
        ["Change branches", via("refs")]
      ]
    ),
    "",
    "### Most clicked",
    "",
    table(
      ["Target", "Area", "Clicks"],
      countBy(
        all.filter((e) => e.type === "click"),
        (e) => `${str(e["target"])}\0${str(e["area"])}`
      ).slice(0, 20).map(([k, n]) => {
        const [t, a] = k.split("\0");
        return [code(t), a, n];
      })
    ),
    ""
  );
  const dwells = sums.flatMap((x) => x.dwells).filter((d) => d.ms > 0);
  const byFile = /* @__PURE__ */ new Map();
  for (const d of dwells) {
    const cur = byFile.get(d.path);
    byFile.set(d.path, { path: d.path, changed: d.changed, ms: (cur?.ms ?? 0) + d.ms });
  }
  const files = [...byFile.values()];
  const glanced = files.filter((f) => f.ms < 2e3);
  const perHundred = files.filter((f) => f.changed > 0).map((f) => f.ms / f.changed * 100);
  const sc = scrolling(sessions);
  add(
    "## Reading",
    "",
    `- Files looked at: ${files.length}. Median time per file: ${secs(median(files.map((f) => f.ms)))}; median per 100 changed lines: ${secs(median(perHundred))}.`,
    `- Glanced at for under 2s: ${glanced.length} (${pct(glanced.length, files.length)}).`,
    `- Scrolled ${sc.screens.toFixed(0)} screens in total; ${pct(sc.skimmedScreens, sc.screens)} of that faster than ${SKIM_SPEED} screens/second (skimming, not reading).`,
    "",
    "Longest time spent:",
    "",
    table(
      ["File", "Changed lines", "Active time"],
      files.sort((a, b) => b.ms - a.ms).slice(0, 12).map((f) => [code(f.path), f.changed, secs(f.ms)])
    ),
    ""
  );
  const rage = rageClicks(sessions);
  const selections = countBy(
    all.filter((e) => e.type === "click" && num(e["selected"]) > 0),
    (e) => str(e["area"])
  );
  const dead = countBy(
    all.filter((e) => e.type === "click" && e["interactive"] === false && !num(e["selected"])),
    (e) => `${str(e["target"])} in ${str(e["area"])}`
  ).filter(([, n]) => n >= 2);
  const bounced = bounces(sessions);
  const noMatch = all.filter((e) => e.type === "search" && e["matches"] === 0);
  const opened = all.filter((e) => e.type === "note-open").length;
  const cancelled = all.filter((e) => e.type === "note-cancel").length;
  const slow = all.filter((e) => e.type === "diff-loaded" && num(e["ms"]) > SLOW_LOAD_MS);
  const errors = all.filter((e) => e.type === "error" || e.type === "diff-error");
  const viewFlips = sessions.filter((s) => {
    const v = s.events.filter((e) => e.type === "view");
    return v.some((e, i) => i >= 2 && e.t - v[i - 2].t < 6e4);
  }).length;
  add(
    "## Friction signals",
    "",
    `- **Repeated rapid clicks** (${RAGE_CLICKS}+ on the same thing within ${RAGE_WINDOW_MS / 1e3}s): ${[...rage].map(([k, n]) => `${code(k)} \xD7${n}`).join(", ") || "none"}`,
    `- **Clicks on things that do nothing** (2+ times): ${dead.map(([k, n]) => `${code(k)} \xD7${n}`).join(", ") || "none"}`,
    `- **Selected text** (to copy or read closely): ${selections.map(([a, n]) => `${a} \xD7${n}`).join(", ") || "none"}`,
    `- **Came straight back to a file** (A\u2192B\u2192A within ${BOUNCE_WINDOW_MS / 1e3}s): ${[...bounced].map(([k, n]) => `${code(k)} \xD7${n}`).join(", ") || "none"}`,
    `- **Searches with no matches:** ${noMatch.map((e) => code(e["q"])).join(", ") || "none"}`,
    `- **Notes started then cancelled:** ${cancelled} of ${opened} opened`,
    `- **Flipped unified/split 3 times within a minute:** ${viewFlips} session(s)`,
    `- **Slow diff loads** (over ${SLOW_LOAD_MS / 1e3}s): ${slow.map((e) => `${secs(num(e["ms"]))} for ${num(e["files"])} files`).join(", ") || "none"}`,
    `- **Errors:** ${errors.map((e) => code(e["message"])).join(", ") || "none"}`,
    ""
  );
  add("## Timelines", "");
  for (const x of sums) {
    add(
      `### ${x.at.replace("T", " ").slice(0, 16)} \xB7 ${x.repo} \xB7 ${minutes(x.active)} active`,
      "",
      "```",
      ...timeline(x.s),
      "```",
      ""
    );
  }
  return out.join("\n").trimEnd() + "\n";
}

// src/server/reviews.ts
import { mkdir as mkdir3, readFile as readFile4, rename as rename2, writeFile as writeFile3 } from "node:fs/promises";
import path4 from "node:path";
var MAX_REVIEW_BYTES = 5 * 1024 * 1024;
async function reviewsDir(root2) {
  const common = (await git(["rev-parse", "--git-common-dir"], root2)).trim();
  return path4.join(path4.resolve(root2, common), "margin");
}
var fileFor = (dir, pair) => path4.join(dir, `${encodeURIComponent(pair)}.json`);
async function readReview(dir, pair) {
  try {
    return parseReview(await readFile4(fileFor(dir, pair), "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
async function writeReview(dir, pair, review) {
  await mkdir3(dir, { recursive: true });
  const file = fileFor(dir, pair);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile3(tmp, JSON.stringify(review, null, 2));
  await rename2(tmp, file);
}
function parseReview(json) {
  const r = JSON.parse(json);
  if (!r || typeof r !== "object" || !Array.isArray(r.viewed) || !Array.isArray(r.notes) || typeof r.summary !== "string") {
    throw new Error("not a review");
  }
  return { viewed: r.viewed, notes: r.notes, summary: r.summary };
}

// src/server/routes.ts
import { readFile as readFile5 } from "node:fs/promises";
import path5 from "node:path";
var bundled = path5.basename(import.meta.dirname) === "dist";
var projectDir = path5.resolve(import.meta.dirname, bundled ? ".." : "../..");
var publicDir = path5.join(projectDir, "public");
var STATIC = { "/": "index.html", "/style.css": "style.css" };
var TYPES = { ".html": "text/html", ".css": "text/css" };
var MAX_CONTEXT = 1e5;
function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" });
  if (status === 204) res.end();
  else res.end(typeof body === "string" ? body : JSON.stringify(body));
}
async function clientScript() {
  if (bundled) return readFile5(path5.join(projectDir, "dist/app.js"), "utf8");
  const { build } = await import("esbuild");
  const result = await build({
    entryPoints: [path5.join(projectDir, "src/ui/main.ts")],
    bundle: true,
    format: "esm",
    target: "es2023",
    write: false,
    sourcemap: "inline",
    logLevel: "silent"
  });
  return result.outputFiles[0].text;
}
async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_REVIEW_BYTES) throw new Error("review too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
function createHandler(config) {
  const { root: root2, reviewsDir: reviewsDir2 } = config;
  async function meta(res) {
    send(res, 200, {
      app: "margin",
      repo: path5.basename(root2),
      root: root2,
      base: config.base,
      head: config.head,
      ...await listBranches(root2),
      record: config.record,
      analytics: await analyticsOn()
    });
  }
  async function diffRoute(url, res) {
    const q = url.searchParams;
    const base2 = q.get("base");
    const head2 = q.get("head");
    const [baseOk, headOk] = await Promise.all([isValidRef(base2, root2), isValidRef(head2, root2)]);
    if (!baseOk || !headOk) return send(res, 404, { error: `unknown branch or commit: ${baseOk ? head2 : base2}` });
    const context = Math.min(Math.max(Number.parseInt(q.get("ctx") ?? "3", 10) || 3, 0), MAX_CONTEXT);
    const from = q.get("from");
    const to = q.get("to");
    if (from !== null || to !== null) {
      const [fromOk, toOk] = await Promise.all([isValidRef(from, root2), isValidRef(to, root2)]);
      if (!fromOk || !toOk) return send(res, 404, { error: `unknown commit: ${fromOk ? to : from}` });
      const ignoreWhitespace = q.get("ws") === "1";
      const patch2 = await diff(root2, {
        base: base2,
        head: head2,
        mode: "pr",
        context,
        ignoreWhitespace,
        commits: { from, to }
      });
      return send(res, 200, patch2, "text/plain");
    }
    const patch = await diff(root2, {
      base: base2,
      head: head2,
      mode: q.get("mode") === "tips" ? "tips" : "pr",
      context,
      ignoreWhitespace: q.get("ws") === "1",
      worktree: q.get("wt") === "1" && await isCheckedOut(root2, head2)
    });
    send(res, 200, patch, "text/plain");
  }
  async function reviewRoute(req, url, res) {
    const pair = url.searchParams.get("pair");
    if (!pair) return send(res, 400, { error: "missing pair" });
    if (req.method === "GET") return send(res, 200, await readReview(reviewsDir2, pair));
    if (req.method !== "PUT") return send(res, 405, { error: "method not allowed" });
    let review;
    try {
      review = parseReview(await readBody(req));
    } catch (e) {
      return send(res, 400, { error: e instanceof Error ? e.message : String(e) });
    }
    await writeReview(reviewsDir2, pair, review);
    send(res, 204, null);
  }
  return async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? ""))
      return send(res, 403, "forbidden", "text/plain");
    const origin = req.headers.origin;
    if (req.method !== "GET" && origin !== void 0 && origin !== `http://${req.headers.host}`)
      return send(res, 403, "forbidden", "text/plain");
    try {
      if (url.pathname === "/api/meta") return await meta(res);
      if (url.pathname === "/api/diff") return await diffRoute(url, res);
      if (url.pathname === "/api/review") return await reviewRoute(req, url, res);
      if (url.pathname === "/api/commits") {
        const base2 = url.searchParams.get("base");
        const head2 = url.searchParams.get("head");
        if (!await isValidRef(base2, root2) || !await isValidRef(head2, root2))
          return send(res, 200, { commits: [], truncated: false });
        return send(res, 200, await listCommits(root2, base2, head2));
      }
      if (url.pathname === "/api/uncommitted") {
        const head2 = url.searchParams.get("head") ?? "";
        if (!await isCheckedOut(root2, head2)) return send(res, 200, { paths: null, skipped: [] });
        return send(res, 200, await uncommittedPaths(root2));
      }
      if (url.pathname === "/api/file") {
        const ref = url.searchParams.get("ref");
        const file2 = url.searchParams.get("path") ?? "";
        if (!await isValidRef(ref, root2)) return send(res, 404, { error: `unknown branch or commit: ${ref}` });
        if (url.searchParams.get("wt") === "1" && await isCheckedOut(root2, ref))
          return send(res, 200, await fileOnDisk(root2, file2), "text/plain");
        return send(res, 200, await fileAt(root2, ref, file2), "text/plain");
      }
      if (url.pathname === "/api/usage" && req.method === "POST" && config.record) {
        await appendBatch(parseBatch(await readBody(req)));
        return send(res, 204, null);
      }
      if (url.pathname === "/api/stats" && req.method === "POST") {
        if (await analyticsOn()) await appendStats(parseStats(await readBody(req)));
        return send(res, 204, null);
      }
      if (url.pathname === "/api/analytics" && req.method === "POST") {
        const { on } = JSON.parse(await readBody(req));
        if (typeof on !== "boolean") return send(res, 400, { error: 'expected {"on": true|false}' });
        await setAnalytics(on);
        return send(res, 204, null);
      }
      if (url.pathname === "/api/report" && req.method === "POST" && config.record) {
        const sessions = await readSessions();
        return send(res, 200, { file: await saveReport(buildReport(sessions)), sessions: sessions.length });
      }
      if (url.pathname === "/app.js") return send(res, 200, await clientScript(), "text/javascript");
      const file = STATIC[url.pathname];
      if (!file) return send(res, 404, "not found", "text/plain");
      send(res, 200, await readFile5(path5.join(publicDir, file), "utf8"), TYPES[path5.extname(file)]);
    } catch (e) {
      send(res, 500, { error: e instanceof Error ? e.message : String(e) });
    }
  };
}

// src/server/cli.ts
var USAGE = `Usage:
  margin [base] [head]        compare two branches (default: your branch vs main/master)
  margin pr <number|url>      review a GitHub pull request (needs the gh CLI)
  margin report               write a usage report from sessions recorded with --record
  margin analytics [on|off]   show, or turn on/off, the anonymous feature-use counters

Options:
  -C, --repo <path>   use the repo at <path> instead of the current folder
  -p, --port <n>      first port to try (default ${process.env["MARGIN_PORT"] ?? 4747})
  -r, --record        record how you use the page (clicks, scrolls, actions) for \`margin report\`
      --stdout        with report: print the report instead of writing a file
  -h, --help          show this help

Running margin again for the same repo reuses the open server and just opens a tab.`;
var FIRST_PORT = 4747;
var PORTS_TO_TRY = 20;
function fail(message) {
  console.error(`margin: ${message}`);
  process.exit(1);
}
function readArgs() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        repo: { type: "string", short: "C" },
        port: { type: "string", short: "p" },
        record: { type: "boolean", short: "r" },
        stdout: { type: "boolean" },
        help: { type: "boolean", short: "h" }
      }
    });
  } catch (e) {
    return fail(`${e instanceof Error ? e.message : e}

${USAGE}`);
  }
}
function openBrowser(url) {
  if (process.env["MARGIN_NO_OPEN"]) return;
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  execFile3(opener, [url], () => {
  });
}
async function probe(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/meta`, { signal: AbortSignal.timeout(800) });
    const meta = await res.json();
    return meta.app === "margin" ? meta : "other";
  } catch (e) {
    const code2 = e.cause?.code;
    return code2 === "ECONNREFUSED" ? "free" : "other";
  }
}
function listen(server2, port) {
  return new Promise((resolve) => {
    server2.once("error", () => resolve(false));
    server2.listen(port, "127.0.0.1", () => resolve(true));
  });
}
async function resolveRefs(root2, positionals2) {
  if (positionals2[0] === "pr") {
    const pr = positionals2[1] ?? fail("usage: margin pr <number|url>");
    console.log(`margin: fetching pull request ${pr}\u2026`);
    return prRefs(root2, pr).catch((e) => fail(e.message));
  }
  const [argBase, argHead] = positionals2;
  const [base2, head2] = await Promise.all([argBase ?? guessBase(root2), argHead ?? currentBranch(root2)]);
  for (const ref of [base2, head2]) {
    if (!await isValidRef(ref, root2)) fail(`unknown branch or commit "${ref ?? "(none)"}"`);
  }
  return { base: base2, head: head2 };
}
async function report(toStdout) {
  const sessions = await readSessions();
  const markdown = buildReport(sessions);
  if (toStdout) return void process.stdout.write(markdown);
  const file = await saveReport(markdown);
  console.log(`margin: report from ${sessions.length} session(s) in ${sessionsDir()} \u2192 ${file}`);
}
var { values, positionals } = readArgs();
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
if (positionals[0] === "report") {
  await report(!!values.stdout);
  process.exit(0);
}
if (positionals[0] === "analytics") {
  const arg = positionals[1];
  if (arg !== void 0 && arg !== "on" && arg !== "off") fail("usage: margin analytics [on|off]");
  if (arg) await setAnalytics(arg === "on");
  console.log(await describeStats());
  process.exit(0);
}
var record = !!values.record || process.env["MARGIN_RECORD"] === "1";
var cwd = values.repo ? path6.resolve(values.repo.replace(/^~(?=$|\/)/, os2.homedir())) : process.cwd();
if (!existsSync(cwd)) fail(`no such folder: ${cwd}`);
var root = await repoRoot(cwd) ?? fail(`not a git repository: ${cwd}`);
var { base, head, title } = await resolveRefs(root, positionals);
var query = `?${new URLSearchParams({ base, head })}`;
var label = `${title ? `"${title}" \u2014 ` : ""}${base}...${head} in ${path6.basename(root)}`;
var firstPort = Number(values.port ?? process.env["MARGIN_PORT"]) || FIRST_PORT;
var server = http.createServer(createHandler({ root, reviewsDir: await reviewsDir(root), base, head, record }));
for (let port = firstPort; port < firstPort + PORTS_TO_TRY; port++) {
  const found = await probe(port);
  if (typeof found === "object" && found.root === root && !!found.record === record) {
    const url = `http://127.0.0.1:${port}/${query}`;
    console.log(`margin: already running for ${path6.basename(root)}; opening ${label} \u2192 ${url}`);
    openBrowser(url);
    process.exit(0);
  }
  if (found === "free" && await listen(server, port)) {
    const url = `http://127.0.0.1:${port}/${query}`;
    console.log(`margin: ${label} \u2192 ${url}  (Ctrl+C to stop)`);
    if (record) console.log(`margin: recording usage to ${sessionsDir()}; run \`margin report\` afterwards`);
    const notice = await firstRunNotice();
    if (notice) console.log(notice);
    const send2 = () => void uploadStats().catch(() => {
    });
    send2();
    setInterval(send2, 6 * 60 * 60 * 1e3).unref();
    openBrowser(url);
    break;
  }
}
if (!server.listening) fail(`no free port between ${firstPort} and ${firstPort + PORTS_TO_TRY - 1}`);
