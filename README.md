# Margin

Compare two git branches in your browser, and leave notes in the margin for whoever reads them next.
Everything runs locally: your code, file names, branches and notes never leave your machine.
Margin does count which of its features get used; see [Usage stats](#usage-stats).

![Margin showing a branch diff: file tree with a viewed tick, changed words highlighted, and a note on a line](docs/screenshot.png)

## Install

```bash
npm i -g --install-links github:raulmendev/margin
```

`--install-links` makes npm copy the package instead of linking to a temporary clone it then deletes.
Run the same command again to update.

Needs Node 20.11+ and git. `margin pr` also needs the [GitHub CLI](https://cli.github.com).

## Use

Run it inside any repo:

```bash
margin                       # your branch vs main/master
margin pr 123                # a GitHub pull request (number or URL)
margin main feature/login    # any two branches, tags or commits
margin -C ~/code/my-repo     # a repo somewhere else
```

Your browser opens on the diff. On `main` itself, it shows your uncommitted changes, or asks which
branch to review if there are none.
Running `margin` again for the same repo reuses the open server and just opens a new tab.

The server listens on 127.0.0.1, port 4747 by default, or the next free one; pick another with
`-p <port>` (or `MARGIN_PORT`). `margin pr` runs `git fetch` for the PR's branches, which updates
your `origin/…` branches; nothing else Margin does changes your repo. `margin --help` lists every option.

## What you get

- Each file in its own card with a sticky header, so you always know which file you're in.
- Unified view by default, with the exact words that changed highlighted, and syntax colours.
  Split view (press `v`) hatches the empty side so added lines don't look like missing code.
- Sidebar file tree with a filter, change counts, and a "viewed" tick per file.
- Search across the whole diff with match count and next/previous.
- Click any line number to leave a note. **Notes** collects them, with the code each one
  refers to, as Markdown you can copy or download and send to someone.
- **Resolve** a note once it's dealt with, like a resolved conversation on GitHub: it folds to one
  line (click to read it, **Unresolve** to open it again), drops out of the note counts, and is
  left out of the Markdown.
- Show the code around a change: **File start** reveals the imports at the top, and each hidden
  stretch between or after changes can be opened 20 lines at a time or all at once.
- Uncommitted changes included: when the branch you're reviewing is the one checked out, the diff
  goes up to the files on disk, new untracked files too, each tagged **uncommitted**. When
  something changes, the **↻** button lights up: click it (or press `r`) to update the diff. A file
  you'd marked viewed that changed since is unticked. Turn uncommitted changes off with "Include
  uncommitted changes" in the **View** menu, or set them in a link with `&uncommitted=1` or
  `&uncommitted=0`.
- Pick commits: **All commits ▾** next to the branches (or `c`) lists the branch's commits. Click
  one to see only its changes, Shift-click another to take in the ones between, and step through
  them with `[` and `]`. Notes and viewed ticks made there are kept per commit, apart from the
  branch's.
- Lockfiles, minified files and very large diffs start collapsed.
- Light and dark mode follow your system.

By default it shows what the branch changed since it split off, like a PR. Switch to
"Branch tips directly" in the **View** menu to compare the two branches as they are now.

**Where notes live:** in your repo's `.git/margin/` folder, one file per branch pair. They survive
restarts and browser changes, and git never commits them. `margin pr` uses the PR's remote branch
names, so your notes stay with the PR as it gets new commits.

## Usage stats

Margin counts which of its features you use, so we can tell what helps and what gets in the way.
It's on by default and easy to turn off:

```bash
margin analytics        # what's counted so far, and whether it's on
margin analytics off    # or set MARGIN_ANALYTICS=0, or DO_NOT_TRACK=1
```

Or untick "Share anonymous feature-use counts" in the **View** menu.

What's counted is a fixed list of counters, such as "marked viewed with `x`: 4", "copied from the
diff: 2 times, 130 characters", "clicked the swap button: 1", "search with no matches: 1" or
"active minutes: 12". Every counter name is listed in `src/shared/stats.ts`, and anything else is
rejected. Code, file names, repo and branch names, search terms, note text and anything you copy
or paste are never counted, only how often and how much.

Counts are kept per day in `~/.margin/stats/`. Once a day is over, its totals are sent with a
random install id, Margin's version, your OS and Node version. Nothing else identifies you.

## Recording how you use it

To find out what works and what gets in the way, start Margin with `--record` (or set `MARGIN_RECORD=1`):

```bash
margin --record          # a red "● Recording" badge shows in the header
margin report            # writes ~/.margin/reports/report-<time>.md
                         # (or click the badge → Create usage report)
margin report --stdout   # or prints it
```

The page logs clicks (what was clicked, and whether it was clickable at all), scrolling, keyboard
shortcuts, which file you were on and for how long, searches, settings, notes opened and saved, and
errors. It never logs code or note text. Sessions are saved in `~/.margin/sessions/`, one file each;
delete them whenever you like.

The report covers each session, which features you used and never used, keyboard versus mouse,
time per file and how much you skimmed, friction signals (rapid repeated clicks, clicks on things
that do nothing, jumping back to a file you just left, searches with no results, notes you started
and cancelled, slow loads, errors) and a timeline of each session. Hand it to Claude to find what to improve.

## Shortcuts

`j`/`k` next/previous file · `x` mark viewed and move on · `o` collapse · `/` search ·
`f` filter files · `v` unified/split · `c` pick commits · `[`/`]` previous/next commit · `N` notes ·
`?` all shortcuts

## Development

Needs Node 22.18+ (development runs the TypeScript directly; the installed tool only needs 20.11+).

```bash
git clone git@github.com:raulmendev/margin.git && cd margin && npm install
npm run dev -- -C ~/code/some-repo   # runs from src/: edit, then refresh the page
npm run build                        # rebuild dist/ — commit it with your change
npm run check                        # type-check, tests, formatting, dist/ up to date
```

Plain TypeScript, no framework. In development Node runs the server's `.ts` files directly and the
page script is bundled with esbuild on each request. Installed, both come prebuilt from `dist/`,
which is committed so that installing needs no build step and no dependencies.

```
src/
  server/      cli.ts · git.ts · pr.ts · reviews.ts (notes on disk) · routes.ts (HTTP)
               usage-store.ts · report.ts (recording and the usage report) · analytics.ts
  diff/        parse.ts · change-blocks.ts · word-diff.ts · prepare.ts
               expand.ts (showing hidden lines)                          — pure, unit-tested
  highlight/   languages.ts (data) · tokenizer.ts                        — pure, unit-tested
  ui/          main.ts (entry) · state.ts · actions.ts · events.ts · render.ts · tree.ts
               search.ts · notes.ts · highlights.ts · navigation.ts · markup.ts · dom.ts · usage.ts
  shared/      api.ts (server ↔ page types) · usage.ts (recorded events) · stats.ts (usage counters) · html.ts
scripts/       build.ts
public/        index.html · style.css
docs/          screenshot.png
```

## License

[Apache-2.0](LICENSE)
