import { getPriority, setPriority } from "node:os";
import { defaultExclude, defineConfig } from "vitest/config";

/**
 * Root-level config, for `npx vitest run` typed at the repository root.
 *
 * `npm test` doesn't come through here — it runs `-w @zpcrweb/core`, which uses
 * `packages/core/vitest.config.ts` and its `test/**` include. But a bare `npx vitest run` at the
 * root walks the whole tree, and `.claude/worktrees/` holds complete checkouts of this repo: one
 * per branch in flight, each with its own copy of every test file. Left alone it collects them
 * all — 152 files and 2104 tests instead of 39 and 540 — and runs whatever stale code those
 * branches happen to be sitting on, which is both slow and a lie about the working tree.
 *
 * Like packages/core, the run drops its own priority by 5 nice levels relative to whatever
 * launched it, so it yields to interactive sessions on the shared box (see the comment there).
 * Done at config load so the forks vitest spawns afterwards inherit it.
 */
const NICE_STEP = 5;
try {
  setPriority(Math.min(19, getPriority() + NICE_STEP));
} catch {
  /* not permitted on this platform — run at the caller's priority */
}

export default defineConfig({
  test: {
    exclude: [...defaultExclude, "**/.claude/**"],
    // Same cap as packages/core (see the measurements there): the default of one fork per core
    // (17 here) pushes the shared box into swap and makes interactive sessions lag.
    maxWorkers: 4,
    minWorkers: 1,
  },
});
