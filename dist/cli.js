#!/usr/bin/env node

// src/server/cli.ts
import { execFile as execFile3 } from "node:child_process";
import { existsSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path3 from "node:path";
import { parseArgs } from "node:util";

// src/server/git.ts
import { execFile } from "node:child_process";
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
    ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads", "refs/remotes"],
    root2
  );
  return out.split("\n").filter((b) => b && !b.endsWith("/HEAD"));
}
function diff(root2, o) {
  const range = `${o.base}${o.mode === "tips" ? ".." : "..."}${o.head}`;
  const args = ["diff", "--no-color", "--no-ext-diff", "-M", `-U${o.context}`];
  if (o.ignoreWhitespace) args.push("-w");
  return git([...args, range, "--"], root2);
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

// src/server/reviews.ts
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
var MAX_REVIEW_BYTES = 5 * 1024 * 1024;
async function reviewsDir(root2) {
  const common = (await git(["rev-parse", "--git-common-dir"], root2)).trim();
  return path.join(path.resolve(root2, common), "margin");
}
var fileFor = (dir, pair) => path.join(dir, `${encodeURIComponent(pair)}.json`);
async function readReview(dir, pair) {
  try {
    return parseReview(await readFile(fileFor(dir, pair), "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
async function writeReview(dir, pair, review) {
  await mkdir(dir, { recursive: true });
  const file = fileFor(dir, pair);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(review, null, 2));
  await rename(tmp, file);
}
function parseReview(json) {
  const r = JSON.parse(json);
  if (!r || typeof r !== "object" || !Array.isArray(r.viewed) || !Array.isArray(r.notes) || typeof r.summary !== "string") {
    throw new Error("not a review");
  }
  return { viewed: r.viewed, notes: r.notes, summary: r.summary };
}

// src/server/routes.ts
import { readFile as readFile2 } from "node:fs/promises";
import path2 from "node:path";
var bundled = path2.basename(import.meta.dirname) === "dist";
var projectDir = path2.resolve(import.meta.dirname, bundled ? ".." : "../..");
var publicDir = path2.join(projectDir, "public");
var STATIC = { "/": "index.html", "/style.css": "style.css" };
var TYPES = { ".html": "text/html", ".css": "text/css" };
var MAX_CONTEXT = 1e5;
function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" });
  if (status === 204) res.end();
  else res.end(typeof body === "string" ? body : JSON.stringify(body));
}
async function clientScript() {
  if (bundled) return readFile2(path2.join(projectDir, "dist/app.js"), "utf8");
  const { build } = await import("esbuild");
  const result = await build({
    entryPoints: [path2.join(projectDir, "src/ui/main.ts")],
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
      repo: path2.basename(root2),
      root: root2,
      base: config.base,
      head: config.head,
      branches: await listBranches(root2)
    });
  }
  async function diffRoute(url, res) {
    const q = url.searchParams;
    const base2 = q.get("base");
    const head2 = q.get("head");
    const [baseOk, headOk] = await Promise.all([isValidRef(base2, root2), isValidRef(head2, root2)]);
    if (!baseOk || !headOk) return send(res, 404, { error: `unknown branch or commit: ${baseOk ? head2 : base2}` });
    const context = Math.min(Math.max(Number.parseInt(q.get("ctx") ?? "3", 10) || 3, 0), MAX_CONTEXT);
    const patch = await diff(root2, {
      base: base2,
      head: head2,
      mode: q.get("mode") === "tips" ? "tips" : "pr",
      context,
      ignoreWhitespace: q.get("ws") === "1"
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
    try {
      if (url.pathname === "/api/meta") return await meta(res);
      if (url.pathname === "/api/diff") return await diffRoute(url, res);
      if (url.pathname === "/api/review") return await reviewRoute(req, url, res);
      if (url.pathname === "/app.js") return send(res, 200, await clientScript(), "text/javascript");
      const file = STATIC[url.pathname];
      if (!file) return send(res, 404, "not found", "text/plain");
      send(res, 200, await readFile2(path2.join(publicDir, file), "utf8"), TYPES[path2.extname(file)]);
    } catch (e) {
      send(res, 500, { error: e instanceof Error ? e.message : String(e) });
    }
  };
}

// src/server/cli.ts
var USAGE = `Usage:
  margin [base] [head]        compare two branches (default: your branch vs main/master)
  margin pr <number|url>      review a GitHub pull request (needs the gh CLI)

Options:
  -C, --repo <path>   use the repo at <path> instead of the current folder
  -p, --port <n>      first port to try (default ${process.env["MARGIN_PORT"] ?? 4747})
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
    const code = e.cause?.code;
    return code === "ECONNREFUSED" ? "free" : "other";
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
var { values, positionals } = readArgs();
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
var cwd = values.repo ? path3.resolve(values.repo.replace(/^~(?=$|\/)/, os.homedir())) : process.cwd();
if (!existsSync(cwd)) fail(`no such folder: ${cwd}`);
var root = await repoRoot(cwd) ?? fail(`not a git repository: ${cwd}`);
var { base, head, title } = await resolveRefs(root, positionals);
var query = `?${new URLSearchParams({ base, head })}`;
var label = `${title ? `"${title}" \u2014 ` : ""}${base}...${head} in ${path3.basename(root)}`;
var firstPort = Number(values.port ?? process.env["MARGIN_PORT"]) || FIRST_PORT;
var server = http.createServer(createHandler({ root, reviewsDir: await reviewsDir(root), base, head }));
for (let port = firstPort; port < firstPort + PORTS_TO_TRY; port++) {
  const found = await probe(port);
  if (typeof found === "object" && found.root === root) {
    const url = `http://127.0.0.1:${port}/${query}`;
    console.log(`margin: already running for ${path3.basename(root)}; opening ${label} \u2192 ${url}`);
    openBrowser(url);
    process.exit(0);
  }
  if (found === "free" && await listen(server, port)) {
    const url = `http://127.0.0.1:${port}/${query}`;
    console.log(`margin: ${label} \u2192 ${url}  (Ctrl+C to stop)`);
    openBrowser(url);
    break;
  }
}
if (!server.listening) fail(`no free port between ${firstPort} and ${firstPort + PORTS_TO_TRY - 1}`);
