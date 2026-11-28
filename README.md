# Margin

Compare two git branches in your browser, and leave notes in the margin for whoever reads them next. Everything runs locally: nothing leaves your machine.

```bash
margin                      # current branch vs main (or master)
margin main                 # current branch vs main
margin main feature/login   # any two branches, tags or commits
margin -C ~/code/my-repo main feature/login   # from any folder: point it at the repo
```

It starts a local server on 127.0.0.1, opens your browser, and stops with Ctrl+C.

## Install

```bash
git clone git@github.com:raulmendev/margin.git
cd margin && npm install && npm link    # puts `margin` on your PATH
```

Needs Node 22.18+ (it runs the TypeScript directly).

## What you get

- Each file in its own card with a sticky header, so you always know which file you're in.
- Unified view by default, with the exact words that changed highlighted. Split view
  (press `v`) hatches the empty side so a block of added lines doesn't look like missing code.
- Sidebar file tree with a filter, change counts, and a "viewed" tick per file.
- Mark a file as viewed to collapse it; progress is saved per branch pair.
- Search across the whole diff with match count and next/previous.
- Click any line number to leave a note. **Notes** collects them, with the code each one
  refers to, as Markdown you can copy or download and send to someone.
- Lockfiles, minified files and very large diffs start collapsed.
- Light and dark mode follow your system.

Defaults to comparing from where the branch split off (what a PR shows); switch to
"Branch tips directly" in the toolbar to compare the two tips as they are now.

Notes and viewed state live in your browser's localStorage, keyed by repo and branch pair.

## Code layout

Plain TypeScript, no framework. Node runs the server's `.ts` files directly; the server bundles
`src/ui` for the browser with esbuild on each page load, so edits show up on refresh.

```
src/
  server/      cli.ts (arguments, startup) · git.ts (every git call) · routes.ts (HTTP)
  diff/        parse.ts · change-blocks.ts · word-diff.ts · prepare.ts   — pure, unit-tested
  highlight/   languages.ts (data) · tokenizer.ts                        — pure, unit-tested
  ui/          main.ts (entry) · state.ts · actions.ts · events.ts · render.ts · tree.ts
               search.ts · notes.ts · highlights.ts · navigation.ts · markup.ts · dom.ts
  shared/      api.ts (server ↔ page types) · html.ts
public/        index.html · style.css
```

```bash
npm test            # Vitest
npm run typecheck   # tsc, no emit
npm run format      # Prettier
npm run check       # all three, as CI would
```

## Shortcuts

`j`/`k` next/previous file · `x` mark viewed and move on · `o` collapse · `/` search ·
`f` filter files · `v` unified/split · `N` notes · `?` all shortcuts
