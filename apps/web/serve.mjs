/**
 * `npm run serve`: build the app, then keep rebuilding it on every edit while `vite preview`
 * serves the result. This, not the dev server, is what runs on the user's port (README, "Dev
 * server ports"): preview serves only the built `dist/`, so it has no `/@fs/`, no on-the-fly
 * compiling and no `?raw`, where the dev server's file-serving bugs have been.
 *
 * One process, through Vite's API: the watcher's first build is the initial `vite build`, and
 * preview starts only once it has finished, so it never serves a missing or stale `dist/`. Each
 * later rebuild replaces `dist/`; preview looks files up per request, so reloading the page shows
 * it. No hot reload. Ctrl-C or a kill stops the watcher and the server together.
 *
 * The watcher follows every module in the build, so edits to `@zpcrweb/core`'s source (aliased
 * in vite.config.ts) rebuild too. A sample added to `samples/` shows up on the next rebuild.
 *
 * The preview port comes from vite.config.ts. `--port <n>` overrides it, as with `vite preview`.
 */
import { build, preview } from "vite";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

const args = process.argv.slice(2);
const portArg = args.indexOf("--port");
const port = portArg >= 0 ? Number(args[portArg + 1]) : undefined;
if (port !== undefined && !(Number.isInteger(port) && port > 0)) {
  console.error("serve: --port needs a port number (not 0: Vite reads 0 as unset)");
  process.exit(2);
}

const watcher = await build({ root, build: { watch: {} } });

let server;
let stopping = false;
async function stop(code) {
  if (stopping) return;
  stopping = true;
  await Promise.allSettled([watcher.close(), server?.close()]);
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(0));

watcher.on("event", async (event) => {
  if (event.result) await event.result.close();
  if (event.code === "ERROR" && !server) {
    // The first build failed: nothing to serve. A later failure is only logged: the watcher keeps
    // going, and the next good edit rebuilds.
    console.error("serve: the first build failed; not starting preview");
    await stop(1);
  }
  if (event.code !== "END" || server || stopping) return;
  server = await preview({
    root,
    preview: port === undefined ? {} : { port, strictPort: true },
  });
  server.printUrls();
});
