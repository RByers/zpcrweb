import { getPriority, setPriority } from "node:os";
import { defineConfig } from "vitest/config";

/**
 * Be a good neighbour on a shared box (TEST-PROFILE.md, "Sharing the machine").
 *
 * The suite usually runs on a modest server alongside several interactive agent sessions. Left
 * at vitest's default of one fork per core (17 here) a run saturated every core for ~8 s and
 * took ~1.9 GB, enough to make those sessions lag. Measured on that box (Core Ultra 5 125H,
 * 4 P-cores + 10 E-cores): 2 workers 20.2 s, 4 workers 11.4 s, 6 workers 10.1 s, 17 workers
 * 8.0 s — past 4 the extra workers buy little, at about twice the memory (0.9 GB vs 1.9 GB).
 *
 * The run also drops its own priority by 5 nice levels, relative to whatever launched it, so
 * it yields to the session that started it under contention without being starved (nice +5 is
 * still about a third of that session's CPU share, and costs nothing on an idle machine). It
 * happens here, at config load, so the forks vitest spawns afterwards inherit it.
 */
const NICE_STEP = 5;
try {
  setPriority(Math.min(19, getPriority() + NICE_STEP));
} catch {
  /* not permitted on this platform — run at the caller's priority */
}

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    maxWorkers: 4,
    minWorkers: 1,
  },
});
