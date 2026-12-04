# AGENTS.md

Only instructions to agents belong here, kept short because every session loads it. Information
*about* the project goes in [`README.md`](./README.md) (start there: layout, commands, format-doc
index, UI tooling, URL-hash keys), the `ARCHITECTURE.md` files, the format docs and `tools/*.md`;
at most point to it from here.

## Where agent configuration lives

Agent config is vendor-neutral: instructions in `AGENTS.md` files, skills in
`.agents/skills/<name>/SKILL.md`. `.claude/skills` is a symlink to `.agents/skills`; nothing under
`.claude/` needs to change for a new skill. There is no `CLAUDE.md`: Claude Code loads `AGENTS.md`
on its own when there's no `CLAUDE.md` (or `CLAUDE.local.md`), and adding one would hide `AGENTS.md`.

## Git workflow

**No pull requests, and history is always linear** — no merge commits, ever. Work in worktrees
branched from local `main` and fast-forward `main` when done. The operator tests manually and
pushes to deploy; never push or create branches on `origin`.

- Worktrees go under `.claude/worktrees/<branch>` (`git worktree add .claude/worktrees/<branch> -b
  <branch> main`), never a sibling of the checkout. After creating one, check it's up to date with
  local `main` and rebase if not. Secrets need no copying (see Secrets).
- When done: rebase onto `main`, run the tests, and typecheck — `npm run typecheck` covers only
  core, so a change under `apps/web` also needs `npm run typecheck -w @zpcrweb/web`. `npm test`
  passes on code that doesn't compile; that's how a type error once reached `main`.
- Land with `git -C ~/projects/zpcrweb merge --ff-only <branch>` (`git -C`, not `cd`; the "Shell
  cwd was reset" note is harmless). If you called `EnterWorktree` in this conversation, first
  `ExitWorktree` with `action: "keep"` (never `"remove"`) and run it from the main checkout, and
  edit nothing after leaving (more work needs a new `EnterWorktree`); otherwise run it from the
  worktree. If it's refused anyway (a `claude -w` session), don't work around it: give the operator
  `! git -C ~/projects/zpcrweb merge --ff-only <branch>`. Leave the worktree and branch in place;
  archiving the session removes them.
- If the fast-forward fails, your branch is stale: rebase again. Never `--no-ff` or `-m`, and never
  rebase commits reachable from `origin/main`.
- **`main` only moves forward.** Never `reset`, `branch -f` or `checkout -B` it: other agents land
  concurrently (a `reset` cost two agents their commits on 2026-08-09). To revise work on `main`,
  commit a fix on top; re-landing an edited copy can't fast-forward.
- After landing, report what merged as lines added/removed in five rows — core, core tests, UI, UI
  tests (the browser harness in `tools/`), docs (every `*.md`) — plus "other", every row even when
  zero (`<old-main>` is `main`'s tip before the merge, normally `main@{1}`):

  ```sh
  git diff --numstat main@{1}..main | awk '
    $3 ~ /^packages\/core\/test\//          {c="core tests"}
    $3 ~ /^packages\/core\/src\//           {c="core"}
    $3 ~ /^tools\/(uitest|uishot|harness)\.mjs$/ {c="UI tests"}
    $3 ~ /^apps\/web\/src\//                {c="UI"}
    $3 ~ /\.md$/                            {c="docs"}
    c=="" {c="other"} {a[c]+=$1; d[c]+=$2; c=""}
    END {for (k in a) printf "%-11s +%d / -%d\n", k, a[k], d[k]}'
  ```

Repo-local git config enforces linear history; on a fresh clone apply it from README, "Local git
config", and don't change its `merge.conflictStyle`.

## Keeping documentation current

- With every change, update the `ARCHITECTURE.md` files to stay a concise, accurate summary of the
  design, with pointers to other relevant files.
- **Read the relevant format doc (indexed in README) before changing a decoder** in
  `packages/core/src`, and update it in the same commit.
- Adding or changing a file in `tools/`: add or update its row in `tools/README.md` and its own
  doc beside it, in the same commit.
- Before writing or restructuring a doc, or renumbering its sections, read README, "How the docs
  are written" (problem first, provenance and rejected ideas in appendices, `> **Future:**`
  callouts, numbered sections cited from code, and updating every citation on a renumber).

## Writing user-visible text

**Never cite a repo file from the UI** — no `alf.md §7.6` or source filenames in copy, headings,
tooltips, empty states or errors. The user has a thermocycler, not this repo. Say the thing
instead (*"the `.alf` run report stored with this run"*), and keep the citation in a code comment
beside the text. File extensions and instrument vocabulary (`.alf`, `.Plateread`, `.prcl.txt`,
`PLATEREAD`) are fine: they're the user's own.

## Raw views show everything

**A raw view shows everything the file contains, in exactly the detail the file holds it in**;
other views simplify. For every format and decoded raw renderer: don't drop a field for being empty
or uninterpretable, and if core doesn't parse a field yet, add it to core. Adding (naming fields,
joining a row to what explains it, deriving what the file implies) is fine; subtracting is not.
Reasoning and example: `apps/web/ARCHITECTURE.md`, "Raw views".

## Secrets

The CFX decryption password is in `~/.secrets/zpcrweb/secrets.json`, read by every checkout. Never
copy it into the repo or a worktree, commit it, print it into a transcript, or put it anywhere but a
`#cfxPassword=` URL fragment (URL-escaped — it can contain `#`). Only `describe.skipIf(!PW)` tests
need it, so a missing secrets file is never a reason to stop.

## UI testing

Use judgment: a CSS or label tweak needs no browser; layout, charts, view switching or state
handling usually do, and one `uishot` run is cheap. Read a tool's doc before driving it or adding a
check: [`tools/uishot.md`](tools/uishot.md), [`tools/uitest.md`](tools/uitest.md),
[`tools/harness.md`](tools/harness.md).

- **`node tools/uishot.mjs` — look.** Capture every view you touched in one run and read its single
  contact sheet, not per-view screenshots. The text report (`console clean` vs `PROBLEMS`) may be
  enough; `--max-width 900` for a quick "is it broken" check. Skip it for changes that render nothing.
- **`npm run test:ui` — assert** (~100s, not part of `npm test`). Before committing any change
  under `apps/web/src`, or to core's `usb/`, experiment, plate-edit, `.alf`, melt or file-kind code,
  check the file list in `tools/uitest.md`, "When to run it", and run it if yours is there.
- **Never write a fixed `sleep` into a check** except for a negative assertion or input pacing, with
  a comment saying which; wait on the state you assert. Every wait that times out fails the run.
  Rules and helpers (`flushWrites`, `reloadAt`, `what:`): `tools/uitest.md`, "Writing a check".
  New checks go in `uitest.mjs`/`harness.mjs`, never a third script.
- **Dev servers:** `npm run dev` takes a random port and is for your own checks only. To show the
  user a worktree, run `DEV_PORT=user npm run serve` there and give them `http://localhost:5173`; if
  5173 is taken, tell them rather than stopping a server you didn't start. Stop servers you start,
  never pass `--port 0` (Vite then takes 5173), and don't widen `server.fs.allow` beyond the one
  directory a new import needs. Details: README, "Dev server ports".
- Chrome always runs headless (`--headless=new`): this account has no display, so headful hangs.
