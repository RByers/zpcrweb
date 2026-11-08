import { readdirSync, readFileSync } from "node:fs";
import { getPriority, setPriority } from "node:os";

const NICE_STEP = 5;

/**
 * Drop this test run's priority by 5 nice levels, relative to whatever launched it (see the
 * comment in `vitest.config.ts` for why). Both vitest configs call it at load, so the forks vitest
 * spawns afterwards inherit it.
 *
 * Some of the run's work is already going by then and wouldn't inherit anything: Linux nice is
 * per thread, so the threads this process already has (libuv's pool) keep their own priority, and
 * so does the esbuild service vite started to bundle the config, which goes on to transform every
 * test file. So every thread of this process and of its existing children is reniced, not just
 * the main thread. Without /proc (not Linux) tid 0 is the whole process. Each call lowers the
 * priority another step, so call it once per process.
 */
export function lowerTestPriority(): void {
  const nice = Math.min(19, getPriority() + NICE_STEP);
  const tids: number[] = [];
  try {
    const own = readdirSync("/proc/self/task");
    const children = own.flatMap((tid) =>
      readFileSync(`/proc/self/task/${tid}/children`, "utf8").split(" ").filter(Boolean),
    );
    for (const pid of ["self", ...children]) {
      try {
        tids.push(...readdirSync(`/proc/${pid}/task`).map(Number));
      } catch {
        /* the child has exited */
      }
    }
  } catch {
    tids.push(0);
  }
  for (const tid of tids) {
    try {
      setPriority(tid, nice);
    } catch {
      /* not permitted on this platform, or the thread has exited — leave it at the caller's priority */
    }
  }
}
