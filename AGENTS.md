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

## Git workflow: restricted, pulled from argus

Work lands on local `main` in batches. Only the operator changes `main` on GitHub, pulling tested
work from this checkout; GitHub enforces it (no collaborator access, or a `restrict-main` ruleset).
No pull requests, and linear history (never a merge commit).

- Branch from an up-to-date local `main` in a worktree under `.claude/worktrees/`
  (`EnterWorktree`).
- When work is complete (tests pass, committed), land it without asking: `git rebase main` in the
  worktree, then:
  1. If you called `EnterWorktree` in this conversation, `ExitWorktree` with `action: "keep"`
     (never `"remove"`) and edit nothing afterwards. Otherwise (argusRemote, Claude Desktop) stay
     where you are.
  2. Run `git -C <main checkout> merge --ff-only <branch>` (`git -C`, not `cd`).
  3. If Claude Code refuses it (a session started with `claude -w`), say so and give the operator
     `! git -C <main checkout> merge --ff-only <branch>`.
- Leave the worktree and branch; a nightly timer prunes merged ones. If uncommitted changes in the
  main checkout block the merge, leave them and report; if the fast-forward fails, rebase again.
  `main` only moves forward (other agents land here concurrently): never `reset`, `branch -f` or
  `checkout -B` it.
- Never push anything to GitHub, even with access, and don't route around a rejected push. To pick
  up the operator's pushes, run `git -C <main checkout> pull --ff-only`. Never rebase commits
  already on `origin/main`.

This project's main checkout is `~/projects/zpcrweb`. In addition:

- Before committing, typecheck as well as test: `npm run typecheck` covers only core, so a change
  under `apps/web` also needs `npm run typecheck -w @zpcrweb/web`. `npm test` passes on code that
  doesn't compile; that's how a type error once reached `main`.
- To revise work already on `main`, commit a fix on top; re-landing an edited copy can't
  fast-forward.
- After landing, report what merged as lines added/removed in five rows — core, core tests, UI, UI
  tests (the browser harness in `tools/`), docs (every `*.md`) — plus "other", every row even when
  zero (`main@{1}` is `main`'s tip before the merge):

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

- Repo-local git config enforces linear history; on a fresh clone apply it from README, "Local git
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

The CFX decryption password is in `~/.secrets/zpcrweb/secrets.json`, read by every checkout (no
copying into worktrees). Never commit it, print it into a transcript, or put it anywhere but a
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
- **Dev servers:** to show the user a worktree, run `DEV_PORT=user npm run serve` there and give
  them the URL README's "Dev server ports" names; if that port is taken, tell them rather than
  stopping a server you didn't start. Stop servers you start, and never pass `--port 0` (Vite then
  takes the user's port).
- Chrome always runs headless (`--headless=new`): this account has no display, so headful hangs.
