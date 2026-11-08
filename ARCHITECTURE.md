# Architecture

Key design points for the zpcrweb project. For the `.Plateread` binary format itself, see
[`plateread.md`](./docs/plateread.md); for the `.pcrd` XML format, see [`pcrd.md`](./docs/pcrd.md).

## Format documentation

Every reverse-engineered Bio-Rad file format (or sub-format, like the shared ICFF container)
gets its own `*.md` doc under [`docs/`](./docs) — [`plateread.md`](./docs/plateread.md), [`dcal.md`](./docs/dcal.md),
[`pltd.md`](./docs/pltd.md), [`pcrd.md`](./docs/pcrd.md), [`icff.md`](./docs/icff.md). The one non-format
exception is [`calibration.md`](./docs/calibration.md), which documents the channel→dye
color-separation algorithm built on top of `.Dcal` rather than a byte layout, and
[`zpcrweb-json.md`](./docs/zpcrweb-json.md) and [`usb-traffic.md`](./docs/usb-traffic.md), which document
the two entries we *write* into a `.zpcr` rather than ones we decode. Each doc is
self-contained and ends with a pointer to the `packages/core/src` module that implements it, so
the doc is always the entry point for understanding *and* changing a decoder. See
[`README.md`](./README.md) for the full doc ↔ code table.

## Goals

- One parsing library, usable **unchanged** from both a Node app and a browser web app.
- Well-typed output: the consumer never touches raw bytes unless they want to.
- **Three input formats, one output shape.** `.zpcr` (instrument raw output) and `.pcrd` (CFX
  Manager's saved-experiment document) describe overlapping data through very different
  containers — see "Two input formats" below. `parseZpcr`/`parsePcrd` both produce a `Zpcr`,
  so nothing downstream (pivots, the web app's views) needs to know which format it's holding.
  `parseBiomeme` extends the same rule to a genuinely different instrument — see "A third,
  non-CFX input: Biomeme" below.
- Minimal dependencies. One reputable dependency (`fflate`) for ZIP decompression; nothing
  else at runtime.
- An extensive test suite validated against real instrument samples.
- **One analysis per run, computed by the library, and every consumer downstream of it.** A
  baseline, a noise estimate, a threshold and a Cq are not independent numbers a caller can work
  out for itself: they are one derivation, and re-deriving any part of it somewhere else produces a
  *second, equally defensible* answer that then disagrees with the first. So the library owns the
  whole derivation, from the low-level fit (`analysis.ts`'s `baselineCorrectCurve`/
  `computeCqTable`) up through fluorophore matching, target grouping and color separation
  (`runAnalysis.ts`'s `computeRunAnalysis`), and a consumer runs it **once per run over the whole
  plate** — the web app's `useRunAnalysis` is a one-line `useMemo` around it, and `tools/zpcr.mjs`
  calls it directly with no app in between — and everything else — tables, hover cards, exports,
  and the chart's curves, markers and threshold lines alike — reads the result. No consumer, the
  renderer least of all, calls into `baseline.ts`/`threshold.ts` on its own. This is not a style
  preference: the two places that used to run their own copy drifted apart, and the drift was
  visible on screen as a threshold line that missed the Cq marker it was supposed to run through
  (see `apps/web/ARCHITECTURE.md`, "One analysis per run").
- **Client-only: no user data leaves the browser.** See below.

## Client-only: no user data leaves the browser

A user's `.zpcr`/`.pcrd`/`.pltd` file, and everything derived from it — curves, Cq values,
plate/sample/target names, USB traffic logs, run reports — stays on the device that opened it.
Nothing here uploads a file, phones home usage telemetry, or reports errors to a third party;
storage is local (IndexedDB) and the only server involved is the static host serving the app's
own JS/CSS/HTML. This is a hard architectural constraint, not an incidental property of the
current feature set: this is qPCR data from someone's own lab, and the app has no business
being a place it can leak from.

The network calls the app makes with user involvement are all *inbound* — they fetch a file **into**
the app, and send nothing about the data it is already holding. There are two:

- `addUrl` in `apps/web/src/state/useZpcrStore.ts` fetches a URL the user supplies (a shared
  `#load=` link), the same as a drag-and-drop.
- `apps/web/src/lib/github.ts` reads a GitHub repository the user has pointed the app at with a
  `#github=owner/repo` link: one call to list a directory as it is opened, one to fetch a file when
  it is ticked open. This is the one place a request carries anything of the user's, and it is worth
  being precise about what: the repository and path being *asked for*, and — if they supplied one —
  their GitHub token, as an `Authorization` header. Nothing about the files already open, nothing
  derived from them, and nothing at all unless a link put a repository here. Nothing is ever written
  back: there is no commit path, which is why a file opened from a repository is a copy.

Both use `credentials: "omit"`, so a link someone was sent cannot spend their cookies on a fetch.
Anything that starts sending bytes off the device for the app's *own* purposes — telemetry, crash
reporting, a CDN-hosted analytics snippet, an outbound upload of user data — is a violation of this
constraint even if the data looks anonymized, and needs a decision at the architecture level, not a
quiet addition. The distinction that matters is not "does it touch the network" but "who asked, and
what is being sent": both calls above exist because the user followed a link to a file they wanted.

Because this property is easy to violate by accident (a debugging `fetch` left in, a dependency
that bundles its own analytics, an error handler that stringifies parsed file content into a
report) and expensive to verify by inspection every time, the `client-only-audit` skill
(`.agents/skills/client-only-audit/`) exists to check it from the code itself — tracing every
network egress point rather than trusting comments or this doc. It's run occasionally: before a
release, when networking code changes, or on request — not on every commit.

## Monorepo

npm workspaces:

- `packages/core` — `@zpcrweb/core`, the library. No framework, no DOM/Node coupling in the
  core path.
- `apps/web` — the web app, which depends on `@zpcrweb/core`. Scaffolded now, built later
  (see [`TODO.md`](./TODO.md)).
- `samples/` — committed real `.zpcr` files and a matching `.pcrd` (~350 KB) for the same run,
  used by tests as ground truth (see `pcrd.test.ts`'s cross-validation against
  `20260720_FirstQualification.zpcr`), plus a standalone `.pltd` saved outside any run
  (`QuickPlate_96 wells_All Channels.pltd`, the DEFLATE64 container variant) and a standalone
  `.prcl` (`Qualification_Plate_96.prcl`, the protocol-side equivalent — the encrypted container
  the UI suite opens to prove the `.prcl` file kind end to end). Each encrypted
  sample's decrypted payload is committed beside it as `<name>.xml`, so the structural tests
  parse plaintext and only the pipeline tests need the password.

## Why the web app imports core's source

`apps/web` resolves `@zpcrweb/core` to `packages/core/src/index.ts` rather than to the `dist/`
build its `exports` map advertises — via an alias in `vite.config.ts` plus a matching `paths`
entry in `apps/web/tsconfig.json`. **Both must move together**; the alias alone leaves tsc and
the editor reading a stale `dist/index.d.ts` while the browser runs current source, which
surfaces as type errors for code that demonstrably works.

The reason is developer loop speed: with the `dist/` indirection, neither `npm run dev` nor
`npm run serve`'s build watcher reacts to library edits at all, so live work on a decoder needs a second terminal running
`tsup --watch` and pays its `.d.ts` rebuild latency on every save. The alias removes both.

The cost is that nothing in the app exercises the packaged artifact any more — the `exports`
map, the dual ESM/CJS output and the generated `.d.ts` are covered only by `npm run build` at
the repo root. That is an acceptable trade while the web app is the sole consumer; **if the
library ever gains an external consumer, revisit it**, since packaging breakage would then be
able to reach someone before a build catches it. Measured when adopted: production bundle
unchanged (239.37 → 239.42 kB), so Rollup tree-shakes the source as effectively as tsup's
bundle did.

To undo, delete the alias and the `paths` entry; `dist/` resolution resumes with no source
changes, and `"node"` can come out of the web `types` array at the same time (it is needed only
because core's entry re-exports `node.ts`, whose `node:fs/promises` import tsc sees directly
once it reads source).

## Isomorphic input strategy

The core entry points, `parseZpcr(data)` and `parsePcrd(data, options)`, accept
`Uint8Array | ArrayBuffer` — the common denominator available in every JS runtime. Everything
downstream is synchronous and environment-agnostic.

Environment-specific *convenience* wrappers are kept thin and isolated so the core stays
portable:

- `zpcrFromFile(path)` / `pcrdFromFile(path)` (Node) dynamically import `node:fs/promises`, so
  bundlers targeting the browser never pull in Node built-ins unless the function is actually
  referenced.
- `zpcrFromBlob(blob)` / `pcrdFromBlob(blob)` use the `Blob` API, available in both browsers
  and modern Node.

## Two input formats, one output shape

`.zpcr` and `.pcrd` describe the same underlying qPCR run through unrelated containers — a
plain multi-file ZIP written incrementally by the instrument, versus a single encrypted XML
document written once by CFX Manager when a run is opened and saved (see `pcrd.md`). Rather
than let that difference leak into every consumer, `parsePcrd` decodes straight into a `Zpcr`
— the exact same public shape `parseZpcr` produces:

- **Reads, curves, metadata, plates()** all come from the same typed structures either way, so
  `pivot.ts`, the web app's views, and any future consumer are format-agnostic. A `.pcrd`'s
  plate reads are decoded from `<PlateRead>` XML elements (`decodePcrdPlateRead` in `pcrd.ts`)
  into the identical `PlateRead` interface `decodePlateRead` produces from the binary
  `.Plateread` layout — same `wells`/`dark`/`temps`, different source bytes.
- **`PlateRead.fields`** — a read's header as one key/value table whatever it was decoded
  from: the binary file's ICFF descriptor dictionary, or the `.pcrd` header element's
  children. Strictly two fields, `name` and `value`, for both formats.

  The formats disagree on *names* (`BLOCKTEMP` vs `BlockTmp`) and on whether a value is typed
  at all — an ICFF field is an untyped byte range — so **the library makes the type guess, once,
  and hands out only the result**: `temps.ts`'s own int-vs-float rule for temperatures, text
  where the field is a string, a byte count for the bulk arrays. This entry used to also carry
  the raw `IcffEntry` (offset, length, flag, every competing scalar decoding) so a consumer
  could second-guess it, and the web app duly did — six extra columns of ICFF layout and
  endianness rendered by a component that is supposed to be format-neutral. The raw index
  entries now live behind `decodePlateReadDetail()` alone, which is honestly labelled as the
  low-level binary view; nothing is lost, it just isn't in the shape both formats share.

  What the interface unifies is the shape, not the instrument's vocabulary; `temps` remains
  where the two vocabularies are actually reconciled to common keys. The binary file itself —
  size and version words — hangs off the optional `PlateRead.binaryFile`, absent for a `.pcrd`
  read, which is an element of a larger document rather than a file. The net effect is that a
  consumer renders one table and never reaches back into `Zpcr.archive` to re-parse the file a
  read came from.
- **`Zpcr.archive`** — a `.pcrd` has no inner files at all (it's one XML document, not an
  archive), so for a `.pcrd`-derived `Zpcr` this is an honestly empty `ArchiveAccess`:
  `entries` is `[]` and the accessors throw. This library does **not** pretend a `.pcrd` has
  files matching `.zpcr`'s names — the web app instead browses the document's real XML
  structure directly (see `apps/web/ARCHITECTURE.md`), using the full raw document text
  returned as `Pcrd.xml` alongside `zpcr`.
- **`Zpcr.protocolText`** — the thermal protocol's one-line program, sourced from the real
  `ProtocolRunDefinition.txt` file (`.zpcr`) or the `protocol2` element's `runDefinition`
  attribute (`.pcrd`) — the one piece of `.pcrd` data that needed lifting into a proper `Zpcr`
  field (rather than a fake archive entry) because a real `.zpcr` consumer (`ProtocolView`)
  already depended on reading it by name.
- **`Zpcr.protocol()`** — a typed `ProtocolDocument` (name, lid/volume settings, and — when
  available — the ordered step list), to whatever fidelity each format allows without a
  password. A `.pcrd` embeds the full `<protocol2>` XML unencrypted, so this is a full decode
  via `prcl.ts`'s `parseProtocol2` (name comes from the embedded protocol's own
  `identifier`/`header`, e.g. `Unknown.prcl` for an ad-hoc unsaved protocol — not the `.pcrd`'s
  own filename, which isn't guaranteed to match). A `.zpcr`'s real protocol XML lives inside a
  possibly-encrypted `.prcl` archive entry (see `protocols()` below), so `protocol()` instead
  returns a best-effort document built from `protocolText` alone via
  `protocolDocumentFromRunDefinition` (name from `ProtocolName.txt`, lid/volume recovered from
  the `HOTLID`/`VOLUME` directives, no step list).
- **`ProtocolDocument.program`** — the `runDefinition` text decoded into typed directives, each
  with its operands, its 1-based step number and a one-line description of what it does
  (`runDefinition.ts`, `parseRunDefinition`; the language is [`protocol.md`](./docs/protocol.md)).
  Always present, whatever the source, so a consumer never parses the `;`-delimited text itself
  — which is what keeps the web app's protocol views free of format knowledge. The XML step list
  gets the same treatment from `describeProtocolStep()`, and `parseScanMask()` decodes the
  `PLATEREAD` operand (`usb.md` §3.1) for the text form, `.Plateread`'s `CHANNELMASK` and
  `RunInfo.xml`'s `ScanMask` alike. Every duration in those descriptions is written as clock time
  by `formatDuration` (`duration.ts`) — `45:00`, not `2700 s` — which is also what the web app's
  thermal-profile tooltip, its time axis and its `.alf` step table call, so one length of time has
  one spelling wherever it appears.
- **`ProtocolBuilder`** (`protocolBuilder.ts`, [`protocol.md`](./docs/protocol.md) §10) — the same
  language in the other direction: a protocol as a header plus typed steps, immutable, and the
  library's only writer of directive text. It exists so an editor can be built without one
  existing anywhere near the grammar — `END`'s position, the step numbering and a `GOTO`'s
  target are properties of the representation rather than rules a UI has to remember to enforce,
  and reading is strict (it refuses anything it couldn't write back unchanged) precisely so a
  protocol nobody fully understands is never silently rewritten. The web app's protocol editor
  is built on it and touches no text at all.
- **`Zpcr.plates()`** — a `.pcrd` embeds exactly one plate (`plateSetup2`), already decrypted
  along with the rest of the document. `pcrd.ts` reuses `pltd.ts`'s `parsePlatesetup2` (the
  same `<platesetup2>`/`<plateSetup2>` schema, differing only in root-tag case) and wraps it in
  a `PltdEntry` with no password step, so `zpcr.plates()` behaves the same for both formats
  even though only a `.zpcr`'s *embedded* `.pltd` entries actually need a password.

The one place formats stay genuinely distinct is the top-level decrypt step: `parsePcrd`
returns `{ container, needsPassword?, error?, xml?, zpcr? }` (mirroring `parsePltd`'s `Pltd`
shape) because the whole document — not just an embedded plate — is ZipCrypto-encrypted and
needs a password before any of the above exists. `xml` is the full raw decrypted document,
independent of `zpcr` — the app's only way to browse subtrees this module doesn't decode
(`dataAnalysisParameters`, `PersistedData`, …).

## A third, non-CFX input: Biomeme

`parseBiomeme` (`biomeme.ts`) reads a Biomeme handheld device's `.bmrun` run export (Franklin/
Two3/Three9) into the same `Zpcr` shape as `parseZpcr`/`parsePcrd` — but the source instrument
is different enough that the mapping isn't the field-for-field translation `.pcrd` gets above:

- **No optical channels to unmix, but real ones nonetheless.** A CFX reading is a 6-channel
  vector that `calibration.md`'s solve separates into per-dye concentrations; a Biomeme reading
  is per-fluorophore already — the device did its own separation before ever writing the file.
  `Zpcr.dyeSpace: true` says so. `WellCurve.channel` is still a real optical channel, though, not
  an arbitrary index: `parseBiomeme` recovers it from each target's `emissionColor`
  (green/amber/red → channel 0/2/3, i.e. `Ch1`/`Ch3`/`Ch4` — a physical fact about the device's
  LED/filter pairs, not a per-run naming choice, so it's keyed on color rather than on whichever
  dye name an assay happens to use for that channel this time; the indices are chosen to land on
  the same hues `.zpcr`/`.pcrd`'s own channels 1/3/4 already draw as, per `biomeme.md`).
  `computeRunAnalysis` checks `dyeSpace` once and skips color separation entirely for
  such a run — see `apps/web/ARCHITECTURE.md`'s "Dye-space sources skip color separation".
- **No plate reads, because the device already pivoted.** `.zpcr`/`.pcrd` both start from a
  `PlateRead[]` — one header-plus-well-grid record per cycle — that `pivot.ts` turns into curves.
  A Biomeme export has no such per-cycle record at all, only each curve's finished
  `rawData`/cycle series; `Zpcr.reads` is honestly `[]` (mirroring how a `.pcrd`'s `Zpcr.archive`
  is honestly empty above), and `curves()` returns the parsed curves directly rather than
  deriving them.
- **A synthesized, single-row plate**, because the export's `targets` array already carries
  per-well fluorophore, sample and (when set) target/gene assignment — the same information a
  `.pltd`/`plateSetup2` plate carries, just shaped as a flat list instead of a `<platesetup2>`
  document. `parseBiomeme` builds one `PlateDefinition` from it — a single row (a handheld
  device's tube positions are one strip of holders, not a grid), with as many columns as the
  file names distinct positions (3, 6 or 9 on the devices this was measured against; an
  arbitrary count, not a fixed shape) — so the web app's Wells/Samples/Targets rails work with no
  format-specific code, the same way `pcrd.ts` reusing `pltd.ts`'s plate schema does above. A
  plate of exactly one row is still addressed as row 0 ("row A") internally — `wellKey`,
  `groupOf` and everything else here work in row/col, never in a display string — but the app
  drops the now-constant row letter from what it shows, since naming a row that can't vary tells
  a user nothing a bare position number doesn't already say more plainly (`biomeme.md`'s "Wells
  are one row, not a grid").
- **The device's own analysis, carried alongside this library's.** Each target in the export
  states its own baseline-corrected curve, threshold and Cq — a second, independent analysis of
  the same measurement (`threshold.md`'s pipeline is `.zpcr`/`.pcrd`-only; nothing about it
  changes for Biomeme). `parseBiomeme` carries that on `WellCurve.fileAnalysis`
  (`FileAnalysis` — region, baseline fit, corrected curve, threshold, Cq, end-point RFU) after
  correcting the one place the export's conventions differ from this library's: its `cq` counts
  cycles from zero, so `parseBiomeme` shifts it `+1` at the parse boundary and nothing downstream
  has to know (`biomeme.md` §2.1). It is never fed into `computeCqTable` as an input — "one analysis per run" above is about *that*
  pipeline's internal consistency, not a claim that a source file can't also ship its own answer.
  A consumer that wants to compare the two reads `fileAnalysis` and the library's own
  `CqTableEntry` side by side; the web app's Curves view does exactly that behind a pair of
  toggles — see `apps/web/ARCHITECTURE.md`'s "File vs. computed analysis".

What doesn't apply to a handheld device is left honestly absent rather than faked: no `.Dcal`
calibrations, no `.prcl` protocol steps, no per-well gain factors, no reference row. Measured
agreement between the device's own Cq and this library's own algorithm over the committed sample
is in `biomeme.md` §3 — the two disagree substantially (median 4.0 cycles apart where both
report one), because the device's threshold is a per-*curve* value with no stated derivation
while `computeCqTable` resolves one threshold per *fluorophore* (`threshold.md` §5.2); that's the
motivating case for the file/computed toggle rather than a bug to close the gap on.

## Talking to an instrument, not a file (`src/usb/`)

Every other subsystem here decodes bytes someone already saved. `src/usb/` is the exception: it
drives a **live CFX96 over USB**, implementing the protocol in [`usb.md`](./docs/usb.md) — enumeration,
the 5-byte application frame, the ASCII command channel, and file retrieval. Entry point
`CfxDevice`. It gets its own directory rather than a flat module because it is a five-file
subsystem with an internal seam (framing → commands → device), and because "this one talks to
hardware" is worth being able to see in the tree.

**`src/usb/emulator/` is the same protocol spoken from the other end.** The `UsbDeviceLike` seam
takes anything with the right shape, so an object that frames replies, keeps a filesystem and
executes a protocol over a clock is a device as far as `CfxDevice` is concerned — and that is what
makes the whole instrument stack testable in `vitest`, milliseconds, no Chrome and no hardware.
Three things about it are worth knowing before changing it:

- **It speaks the raw protocol, with no shortcuts.** Real 5-byte frames, real command lines, the
  two response shapes, the `passThrough` binary replies, and the `GETFILESLEN`+`LISTALLFILES`
  argument quirk reproduced deliberately. A mock that answered decoded commands would make its
  own tests meaningless.
- **Its clock is the only thing a real instrument does not have.** One interface, three
  implementations: wall time at a live-changeable speed, an accelerated mode with *no timers at
  all* (each `STATUS?` advances the run to the end of the current step, so a run's progress is a
  pure function of how many polls have happened), and a manual clock for tests. Simulated time
  never jumps in either direction — a speed change rebases rather than rescales, because every
  edge the app detects is a difference between successive status replies.
- **It is not evidence about the instrument.** It was written from `usb.md`, as the client was, so
  the two agreeing proves only that they read it the same way (`usb.md` §10). Its fluorescence is
  lifted from a committed recording, one well's curve replicated across all 108 — never
  synthesized — and `encodePlateRead` writes it out as a genuine `.Plateread`. The recording's
  `RunInfo.xml` is kept too, but with its per-run keys rewritten (`emulator/runInfo.ts`): a host
  tells runs apart by that file, so a verbatim copy made every emulated run the same run. Its
  timings are measured ones — start windows, a preheat that depends on the lid, ramps from the
  distance, the plate read, the acknowledgement's delayed release (`schedule.ts`). The one check
  with an outside witness is `test/emulatorFidelity.test.ts`, which replays two recorded sessions
  at it — a heat-block run and a 45-cycle qPCR run, 13 000 commands — and compares every answer,
  the run's edges and its step timings; `emulator.md` §10.1 says what that covers and — at least
  as important — what it does not.

It ships as the `@zpcrweb/core/emulator` subpath, a second `tsup` entry, so the web app can reach
it through a lazy `import()` and a build that never asks for it never carries it.

**It stays isomorphic, the same as everything else, and for a cheaper reason than expected.** The
obvious design is two backends — WebUSB in the browser, libusb in Node — behind an abstract
transport. That isn't needed: node-usb already ships a WebUSB implementation, so a browser
`USBDevice` and node-usb's expose the same `transferIn`/`transferOut` surface. The library
therefore takes a *structural* `UsbDeviceLike` interface naming just the members it uses, which
both satisfy with no adapter and no `instanceof`, and the environments differ only in how the
device handle is obtained. It is spelled structurally rather than imported from
`@types/w3c-web-usb` so core keeps taking no browser-typing dependency (see [Dependency
policy](#dependency-policy)). `usb` itself is an **optional** dependency used only by
`tools/cfx.mjs`; neither core nor the web app imports it.

Two things about the client are load-bearing and easy to undo by accident, both documented at
their definitions:

- **Reading is one background pump, not a read per command.** The IN endpoint is shared by
  channels the host never asked for, so a per-command reader eventually returns unsolicited
  channel-2 traffic as the answer to a channel-1 query, and every reply after it is off by one.
- **Commands are serialized, and some in groups.** There are no request ids — a reply is matched
  to a request by arrival order alone. Worse, `LISTALLFILES` replays whatever the preceding
  `GETFILESLEN` buffered and ignores its own path argument, so listing is an atomic pair;
  `CfxDevice.sequence` is what holds the channel across it.
- **A `transferIn` failure is classified, not uniformly retried.** Chrome throws "A transfer error
  has occurred" for a stalled/babbling endpoint as well as a genuine unplug, and the former is
  usually readable again on the next call — so the pump clears the halted endpoint and retries a
  bounded number of times. What it does *not* retry is a failure that says the handle itself is
  gone: `Cancelled` (the platform tore down the parked transfer — any holder closing or resetting
  the device does it, as does an OS suspend or a re-enumeration `usb.opened` hasn't caught up
  with), `NotFoundError`, and "must be opened first". Those are fatal on the first occurrence,
  because the only recovery is a new connection and retrying just delays it. Either way, failing
  pending commands and calling `onClose` is how the pump ends — see `isUnrecoverableTransferError`
  and the constants at the top of `readLoop` in `device.ts`.
- **Reconnecting is `CfxSession`'s job, not `CfxDevice`'s.** The device reports the drop and stops;
  the session decides what to do about it. On an error close with the caller still wanting a
  connection it asks for a handle again on a backoff, indefinitely, and `reconnectNow()` lets the
  caller short-circuit the wait when it has an event saying the device is back (`navigator.usb`'s
  `connect`, which a replug fires). The case this is for is a run in progress: the instrument keeps
  cycling regardless, so a dropped pipe costs only the host's view of it, and `RunFollower`
  re-establishes its listing baseline on the way back.

**A *session* is a connection kept alive, and it is in the library** (`session.ts`, `runFollower.ts`).
`CfxDevice` speaks the protocol and knows nothing about staying connected; `CfxSession` adds the
status poll and the `busy` gate that serialises it against a file transfer, the reconnect above,
the traffic recording and the capped display window, and the accumulated view of the instrument.
It also sets the instrument's clock and zone offset from the host's on every connection
(`SetDateTime`, as CFX Manager does — `usb.md` §3), but only while the instrument is idle: the
`.alf` report's step timestamps come off that clock, and the instrument otherwise assumes Pacific
and writes every "GMT" stamp hours wrong (`alf.md` §4.1).
`RunFollower` sits on top and holds what a *run* is made of: the step-transition rule, the §7.6
finished-and-held acknowledgement (which waits for the instrument to *release* the run before the
last pull, since `ended` and the report land a second or two after the `CANCEL` —
`CfxDevice.releaseRun`), the first-listing rule and its in-progress exception, which
pass completes a run's file, and which open file is the run on the block (`runningFile`). Both publish a `subscribe`/`state` snapshot in the shape
`useSyncExternalStore` wants, so the React hooks above them are shells.

Two ports keep core free of browser types, and there are only two because a port that exists so one
caller can pass one implementation is a longer path to the same call:

- `CfxSessionOptions.acquire` — *find me a device*, which is the one thing only a browser can do.
- `RunFollowerPorts` — the app's file list: what run it is holding, and where to put what arrives.

Everything else is ordinary timers and ordinary calls, which is why both are driven end to end in
`test/session.test.ts` and `test/runFollower.test.ts` against the emulator, with no DOM.

**A run without a `PLATEREAD` is a different shape of run, not a degenerate one.** The instrument
builds no `CurrentRun` folder for an incubation or an RT hold — measured, the folder is unchanged
from before the run to after the acknowledgement (`usb.md` §7.10) — so `planRun` marks such a plan
`producesRunFile: false` and gives it **no uploads at all**: §7.4's deposit exists to complete a run
folder, and with none coming the files would only land in the *previous* run's folder for its next
puller to carry off. What such a run does leave is its `.alf`, which `CfxDevice.runReport` collects
from `\Storage Card\PCRunReport` — unambiguously this run's, since §7.1 empties that directory at
every start.

**A run that does build a folder gets its files only once it has appeared.** The firmware clears
the previous run out of `CurrentRun` in the seconds after `RemoteRun`, and a file written then can
go with it (`usb.md` §7.4) — so `CfxDevice.startRun` is three phases, `beginRun`,
`awaitRunStart` (polls `STATUS?` until the run shows) and `depositRunFiles` (uploads, then one
listing to confirm they stayed). `CfxSession.startRun` runs them as two operations with the wait
outside the busy gate, so Stop stays usable through the start window.

Driving the real instrument is also what corrected four claims the packet captures had gotten
wrong — `usb.md` §10 collects them. That is the argument for keeping the CLI: a protocol
reverse-engineered from captures is a hypothesis until something speaks it.

## Why fflate

ZIP decompression is the one thing not worth hand-rolling. `fflate` is tiny (~8 KB), has
zero dependencies, is actively maintained, and runs identically in Node and the browser.
`.zpcr` archives are small (hundreds of KB), so we decompress the **whole** archive into
memory up front (`unzipSync`). That keeps the rest of the library synchronous and lets the
low-level archive API serve any file instantly. `fflate` also writes zips (`zipArchive`), used by
the library's three write paths: `attachPlate.ts` (see below), `zpcrwebSettings.ts` (see below),
and `runFolder.ts` (see [below](#a-run-directory-is-a-zpcr-runfolderts)), in an otherwise
read-only library.

**Zipping is not part of any operation.** A `.zpcr` is a ZIP only *at rest*, so the library's one
currency is `ZpcrArchive` — the unpacked archive, entry name → bytes — and every writer
(`attachPlate`, `attachProtocol`, `writeZpcrwebSettings`, `markExperimentBegun`,
`buildExperimentArchive`) takes one and returns a new one. `unzipArchive`/`zipArchive` are the two
steps a caller takes when it has, or wants, a *file*:

```ts
zipArchive(attachPlate(unzipArchive(bytes), plate))
```

There is deliberately no wrapper for that. It is longer, and it says what it costs — which is the
point, since chaining two edits through such a wrapper would zip twice for nothing, and a caller
that holds an archive open across many edits (the web app does, for any run still being written to;
see its [`ARCHITECTURE.md`](./apps/web/ARCHITECTURE.md), "Runs still being written are stored
exploded") pays no ZIP at all. `parseZpcr(bytes)` is the single exception, since bytes are how a
`.zpcr` arrives from a disk or a network; `parseZpcrArchive` is the same parse one step in.

## A run directory *is* a `.zpcr` (`runFolder.ts`)

The instrument keeps a run in `\Storage Card\CurrentRun` as loose files — `RunInfo.xml`, the
`Read*.Plateread` series, the `.Dcal` set, the marker files. A `.zpcr` is a plain ZIP of exactly
those entries — a run directory already *is* a `ZpcrArchive`. So the caller already holds the
archive, and the only open question is the name: `zpcrNameForRunFolder(files)` answers it. No
conversion, no synthesis, and no zip (`zipArchive` is the caller's separate step, and what
`packages/core/test/runFolder.test.ts` checks the round trip through, byte-for-byte against a
committed sample). The call throws when `RunInfo.xml` is missing rather than naming an archive
`parseZpcr` would reject.

Naming the archive takes three rungs, in `zpcrNameFromRunFiles`. A run *this app started* has its
own `zpcrweb.json` in the folder (`usb/runPlan.ts` deposits it — nothing else writes one there),
and that both states the run's name and identifies the folder as ours: such a run takes the file
name its caller chose, if that caller is still following the same run, and otherwise
`<YYYYMMDD>-<name>` via `experiment.ts`'s `runFileBaseName`, dated from the run's own start
(`resolveRunStart`: the `.alf` report's local clock when the folder has the report, else
`RunInfo.xml`'s `RunStartTime` — see `alf.md` §4.1 for why they differ, and by hours). Any
other run — one begun at the touchscreen, or by CFX Manager — keeps `RunInfo.xml`'s `DataFile`,
which is already the name Manager would have saved it under.

A name is only what a *new* file is called. Which file a run being followed belongs in — the one
Start was pressed on, whatever it and the run are each called — is the follower's question, answered
by identity rather than by this derivation (`usb/runFollower.ts`; see the web app's
ARCHITECTURE.md, "A run's file grows by what the instrument wrote").

This is what lets the web app's Instrument view open a run off a connected instrument as an ordinary
file (see [`apps/web/ARCHITECTURE.md`](./apps/web/ARCHITECTURE.md)).

Three smaller functions here serve a caller following a run *as it happens*, where the folder is
read over and over and the archive it already has is the only record of what it downloaded:
`runIdentityFileNames` picks the two entries that say which run a folder holds, `isSameRun`
compares an archive against them, and `runFilesToFetch` answers what an archive still needs — with
the one rule that isn't "do I have this name?": a plate is never fetched into an archive that
already carries one, because a plate's entry name is not fixed and the folder's copy is the one the
app deposited there.

One entry in such an archive did not come off the instrument: `usb-traffic.usblog` (`usb-traffic.bin`
in files written before 2026-10, still read — `isUsbTrafficName`), the log of the
conversation that produced the run (`usbTraffic.ts`, [`usb-traffic.md`](./docs/usb-traffic.md)). It is
stored as binary records rather than the text it renders to — an hour of the status poll is 237 KB
of records against 1.3 MB of text, and ~1 KB against ~41 KB once the ZIP has deflated either — which
is what makes keeping a session's whole wire log with the run cost single-digit KB. The app records
one always and attaches it only when asked; `formatUsbTrafficLog` is the single text rendering, used
by both the console's download button and the Raw files view, and `usbTrafficPreview` is the cut it
applies to a long reply — exported so the app's live console, which builds its lines as messages
arrive rather than from stored records, stops a payload in the same place. Beside that rendering,
`usbTrafficDecode.ts`'s `decodeUsbTrafficLog` *explains* a log for the Raw files view's Decoded
mode: every byte attributed to its item and field, each reply paired with the request it answers
the way `CfxDevice` pairs them, and each payload read with the client's own parsers (`STATUS?`'s
fields, download sizes and upload checksums checked) — [`usb-traffic.md`](./docs/usb-traffic.md)
§6. A download of a log is the same records under the same `.usblog` name
(`usbTrafficDownloadName`), and `.usblog` is a file kind of its own (`fileKind.ts`, category `log`),
so a downloaded log opens straight back into the app.

### Did the run finish? Count its reads (`runCompleteness`)

The same module answers a question the files never state outright. **A cancelled run is not marked
as cancelled anywhere**: it writes the same `ended` marker as a completed one, and its `.alf` run
report's user-aborted flag stays `False` with the sentinel still reading `Protocol completed.`
(measured — [`usb.md`](./docs/usb.md) §7.8, [`alf.md`](./docs/alf.md) §6). The one live signal, `STATUS?`'s
cancelled bit, never reaches a file.

What is left is arithmetic: a run that stopped short holds **fewer `Read*.Plateread` files than
its own protocol asks for**. `expectedPlateReads` (`runDefinition.ts`) gets that number by walking
the protocol's `GOTO` loops on paper, and `runCompleteness(zpcr)` compares it with what the
archive holds. Being wrong here mislabels an honest run, so it answers `null` — never
"incomplete" — for a protocol with no `PLATEREAD`, one using the compact `MELT` form whose read
count this project has never observed, or a loop that doesn't terminate; a run still in progress
is unfinished rather than incomplete; and *more* reads than expected is ordinary (`ADDCYCLES`).
Every committed sample matches exactly, which is what
`packages/core/test/runCompleteness.test.ts` asserts. Because it is a comparison rather than a
stored flag, it works on any run from any source — including a `.pcrd`, which has no markers at
all and is judged on the read count alone.

### An experiment's file exists before the run does (`experimentArchive.ts`)

Assembling a `.zpcr` backwards from what the instrument has written leaves a window — a lid
preheat and a first hold, minutes — in which the run exists on the block and nowhere in the app.
More than that, it leaves no way to *prepare* a run at all: until the instrument had written
something there was nothing to attach a plate to or write a protocol into.

`buildExperimentArchive()` closes both: it writes a `.zpcr` for an experiment that has not been run,
from whichever halves are known — the protocol as `ProtocolRunDefinition.txt` (plus
`ProtocolName.txt`), and the plate as its `.plt.csv` entry — and nothing else. No `RunInfo.xml`, no
plate reads, **no `begun` marker and no `zpcrweb.json`**: naming and starting both happen later, from
the app, on a file that by then already exists. The app calls a `.zpcr` in that state a *pending
experiment* (see [`apps/web/ARCHITECTURE.md`](./apps/web/ARCHITECTURE.md)), and the three functions
that move it along are `attachProtocol`/`attachPlate` (fill in a half, or edit the protocol in
place) and `markExperimentBegun` (add the `begun` marker at the click on Start, which is what ends
the pending state permanently). Like every writer here they take and return an archive, so the
whole sequence costs one `zipArchive` at whatever point a file is actually wanted.

This replaced `runSeed.ts`'s `zpcrSeedArchive()`, which built a very similar archive but only ever at
the click on Start run, from the run plan about to be sent, complete with name and `begun` marker. The
file it produced existed for minutes and nobody chose to create it; a pending experiment is the same
archive made deliberately and early enough to be useful.

Because such an archive may hold **nothing at all** yet, `parseZpcr` treats `RunInfo.xml` as
optional — an archive with a plate read or a protocol is a run whose metadata is simply empty —
rather than rejecting it as malformed. Some entry must still identify it as a run, so a bare ZIP
renamed `.zpcr` is still refused, and for an experiment created from scratch the entry that does that
is **`zpcrweb.json`**: this app's own settings document, saying "zpcrweb made this archive", by
presence rather than content (it may be an empty `{}` until the experiment is named). An earlier
version wrote a zero-length `ProtocolRunDefinition.txt` for this instead, which was worse in exactly
the way it sounds — the archive claimed a protocol entry it did not have, and the file's own Raw tab
listed it as one. An experiment with no protocol now holds no protocol. The app greys out the views
whose data is absent instead of drawing empty frames.

## Plate CSV + attaching a plate (`plateCsv.ts`, `attachPlate.ts`)

There's no real (encrypted) `.pltd` *writer* — not worth building for a format the app only
ever needs to read. Instead, `plateCsv.ts` defines a small zpcrweb-only plain-text plate
format — CSV, canonical extension **`.plt.csv`** (`plateToCsv`/`parsePlateCsv`,
`isPlateCsvName`) — as the thing the app can actually produce: one `# key: value` header block
of plate-level metadata, then one CSV row per well, column-major (`A1, B1, C1, … A2`), the
order a plate is filled down. Row order is presentation only — `parsePlateCsv` places each row
by its own well label and derives the plate's target/sample lists by walking the wells, so a
file re-sorted in a spreadsheet reads back identically. The fixed columns (`Well`, `SampleType`,
`Sample`, plus `Replicate`/`Quantity` when any well on the plate uses them — most don't, and a
column of empty cells says nothing) are followed by one column per fluorophore, labelled with
the dye name and nothing else (a channel is never written — see below), whose cells hold only that well's target
for it (empty = fluor absent, `+` =
present with no target) — so a plate reads as a target-per-fluor grid in a spreadsheet. Those
columns are ordered by ascending channel (unknown-channel dyes last, `pltd.ts`'s shared
`byChannel`), so each well row reads its fluors low channel → high; like row order it's
presentation only, since `parsePlateCsv` keys each cell to its column heading and re-sorts. They
are the plate's whole fluor list.
The `SampleType` cell holds a normalized type name (`unknown`, `ntc`, …), but a raw CFX
`wellSampleType` code is accepted too and normalized on read — which is how an `other` well
round-trips: since `other` means "a code we didn't recognize" rather than a type, `plateToCsv`
writes the preserved `sampleTypeRaw` instead of inventing a `wcOther` that no CFX tool emits.

**Editing a plate** is `plateEdit.ts`, the plate's answer to `ProtocolBuilder` above: pure
functions from one `PlateDefinition` to the next (`editWells`, `applyWellPatches`,
`setPlateFluors`), so the app's plate editor owns the interaction and the library owns what a
plate is allowed to look like afterwards. A `WellPatch`'s fields are all optional, and **absent
means leave alone** — which is what lets one edit set the sample across a column without
disturbing the targets in it. Three invariants ride along, each of which a naive in-place edit
gets wrong: the derived fields (`loaded`, `dyeCount`, `targets`, `samples`) are recomputed from
the wells, a well is loaded iff it carries a dye (the `.plt.csv` rule, so an edit can't survive on
screen but not through a save), and the vessel stays stated **once** — giving one well its own
pushes the plate's down onto the others, and wells that all agree hoist back up
([`pltcsv.md`](./docs/pltcsv.md) §3.1).

`plateClipboard.ts` is the same idea for a block of wells: tab-separated text
(`formatPlateBlock`/`parsePlateBlock`, [`pltcsv.md`](./docs/pltcsv.md) §5.1), the same columns spelled
the same way as the CSV's, which is what a spreadsheet puts on the system clipboard — so a column
of sample names copied out of Excel pastes onto a column of wells.

**The file states no optical channel**, and the format has no syntax for one: a channel belongs
to the instrument's optics, not to the plate, so a portable document must not assert one. Nothing
displayed needs it either — a dye is drawn in its own colour, keyed off its own name (the web
app's `lib/fluorColors.ts`), which is right with or without a calibration loaded. Where a channel
is still wanted — to order the fluor list, and to label a chip `Ch1` — `parseZpcr` builds the
dye→channel map lazily (via `dcal.ts`'s `dyeChannelLookup`) and hands it to `parsePlateCsv` as
`channelForFluor`. A dye it doesn't cover leaves `channel` **undefined**; there is deliberately
no positional fallback, because column order carries no meaning and inferring a channel from it
produces a wrong answer that looks plausible rather than a missing one. `WellFluor.channel` and
`PlateFluor.channel` are therefore optional all the way through, and consumers simply omit the
label rather than substituting a default — an unknown channel costs a `Ch<n>` label and nothing
else, so it is not worth flagging (see `apps/web/ARCHITECTURE.md`). Go through `zpcr.plates()`
where an archive is in hand, so the lookup is wired up; a plate CSV read on its own has unknown
channels and full colour.

For a plate CSV that *isn't* in the archive, `Zpcr.channelForDye(dye)` publishes the same cached
lookup, so a caller pairing a run with an outside plate can hand it to `parsePlateCsv` as
`channelForFluor` and get the channels the run's own optics say. That is not the positional guess
ruled out above and not a guess at all: it is one instrument's calibration set applied to a plate
the caller has stated belongs with that run — the app's Instrument view stages exactly that pair (see
`apps/web/ARCHITECTURE.md`). A source with no calibrations of its own (a Biomeme run) answers
`undefined` for every dye, as it should.
Channels drive fluor-list ordering and a chip's `Ch<n>` label, never colour and never the
color-separation solve, so an unknown one costs a label rather than correctness. Wells with nothing on them aren't written at
all, and a well missing from the table parses back as empty, so the only header line that
really matters is `vessel` — everything else is an optional display-only passenger. The plate's `identityKey` (its user-facing name) isn't in the file
either: the file/archive-entry name *is* that identity, so `parsePlateCsv`'s `sourceName`
derives it from the name its caller read the text under.

The `vessel` header carries `PlateDefinition.plateName`, and is deliberately *not* spelled
`plateName`: that field is the consumable type (`BR Clear`/`BR White` — see pltd.md "Vessel
type"), which is what picks the tube type the dye response curve is built for, and the similar
name invited reading it as the plate's own name when the file name is that. It also sits next
to a real `plateType` header, CFX's unrelated template category. The plate's extent rides on
the same line — `# vessel: BR Clear 8x12` — since it's one more fact about the physical plate;
absent, it's inferred from the well labels. A `Vessel` **column** says it per well instead, for a
block loaded with a mix of plastics — the one thing this format describes that no CFX format can,
since a `.pltd` carries the vessel once on its root element. The two are strictly either-or and a
file stating both is rejected, so an empty `plateName` means "ask the wells" (pltcsv.md §3.1;
the analysis builds one calibration matrix per vessel present, calibration.md §3.1). Header values are read up to the first comma, since
a spreadsheet round-trip pads comment lines with trailing commas. It's
deliberately not a CFX format (no `meta`/`fluorId` fidelity), so it isn't a decoder doc in the
table above.

`zpcr.ts`'s `plates()` treats a `.plt.csv` archive entry exactly like a `.pltd` one — wrapped in
a synthetic `Pltd`-shaped result (`pltdFromPlateCsv`) with a dummy `PltdContainer` and
`needsPassword` always `false` — so every existing plate consumer (the web app's Plates/Curves
views) needs zero changes to read one.

`attachPlate.ts`'s `attachPlate(archive, plateFile)` is the write side: drop any existing
`.pltd`/`.plt.csv` entry (at most one plate entry is kept — attaching replaces, not adds) and add
the new one. The web app calls this to "attach a plate to a run": it rewrites the run's own
in-memory archive and re-persists it under the same file id, so the plate travels with the file
with no separate override state to keep in sync — see `apps/web/ARCHITECTURE.md`.

## Analysis settings in the archive (`zpcrwebSettings.ts`)

The library's second write path, and the same idea one level up: a run's **analysis** parameters
— thresholds, §5.2's auto-threshold multiplier, calibration normalization —
belong to the run, not to whichever browser opened it, because they are what decide the Cq it
reports. The entry carries one thing that isn't a parameter: `experimentName`, what the run is
*called*. No CFX format has a field for one (`RunInfo.xml`'s name-ish keys are empty on every
sample; the instrument encodes the name into the filename instead), so `experiment.ts` resolves
stored name → the format's own → a derivation from the filename (`deriveExperimentName`, whose
inverse `runFileBaseName` composes the filename a named run should be saved under).

Every name that becomes a file name goes through one function on the way, `fileName.ts`'s
`safeFileBase`: an **allow-list** of `A-Za-z0-9_-`, everything else `_`, accents folded to their
base letter, runs collapsed, ends trimmed. Allow-list rather than the per-caller deny-lists it
replaced, because a name written here can end up as a path on two operating systems, an entry
inside a `.zpcr`, a download filename and a `RemoteRun` operand (`usb.md` §7.3), and only the
allow-list stays right for the consumer nobody had in mind. `runFileBaseName`, `usb/runPlan.ts`'s
uploads, the CSV exports and the web app's download/clone buttons all call it; each keeps its own
fallback for a name that survives as nothing (`run`, `plate`, `protocol`, `zpcrweb`).

`writeZpcrwebSettings` adds them to the archive as a `zpcrweb.json` entry;
`parseZpcrwebSettings` reads them back through the already-decompressed `Zpcr.archive`, total and
field-by-field so a hand-edited or newer document degrades instead of failing. Full schema and
rationale in [`zpcrweb-json.md`](./docs/zpcrweb-json.md); the app-side scheduling (why writes are
rate-limited, and what a `.pcrd` does instead) in `apps/web/ARCHITECTURE.md`.

## Decoding pipeline

```
raw bytes ─▶ fflate.unzipSync ─▶ { name: Uint8Array }
                                     │
                 ┌───────────────────┼──────────────────────┐
                 ▼                    ▼                       ▼
          RunInfo.xml          Read*.Plateread          (all files)
        parseRunInfo()        decodePlateRead()        ArchiveAccess
                 │                    │                (bytes/text/hexDump)
                 ▼                    ▼
           RunMetadata          PlateRead[]  ──▶  toCurves()  ──▶  WellCurve[]
```

- **`archive.ts`** — decompress + the low-level `ArchiveAccess` facade.
- **`icff.ts`** — parses the trailing **ICFF index** shared by `.Plateread` and `.Dcal`: a
  footer points at a list of field-name slots, each mapping to an offset/length in the file.
  Every other field lookup in those two formats goes through it, so no offsets are hardcoded.
  See [`icff.md`](./docs/icff.md).
- **`plateread.ts`** — `DataView`-based decoder for the 22037-byte `.Plateread` layout, driven
  by the ICFF index: mixed-endian (big-endian scalars, little-endian WELLDATA / DARKDATA float
  arrays). Scalars are guarded (returned only when they validate).
- **`platereadEncode.ts`** — the matching **writer**, and the only encoder here that isn't
  reverse-engineered: no instrument asks to be sent a plate read, so it exists to *synthesize*
  one (the emulator gives every well the same curve). `encodePlateRead(spec)` packs the 42-field
  schema, the fluorescence arrays and the ICFF dictionary from values alone — no template bytes —
  and `decodePlateReadSpec` is its exact inverse. Trusted because re-encoding every `.Plateread`
  in every committed archive reproduces it byte for byte; see [`plateread.md`](./docs/plateread.md) §7.
- **`dcal.ts`** — decodes `.Dcal` pure-dye calibration entries (`zpcr.calibrations()`): one
  dye's fluorescence response across all 6 channels at 4 block temperatures, plus a matching
  empty-plate baseline, also on top of the ICFF index. Also exports `dyeChannelLookup`, the
  one place dye→channel matching (`PRIMARYCHANNEL`, case- and whitespace-insensitive) is
  implemented — see the plate CSV format above. See [`dcal.md`](./docs/dcal.md).
- **`alf.ts`** — decodes the `.alf` run report (`zpcr.runReports()`): the instrument's own
  execution log, one record per *executed* step. Derives what the file only implies — a step's
  wall-clock duration (the next line's timestamp minus its own, since the timestamp is the
  step's *start*), the stage boundaries (where the repeat counter goes backwards) and each
  plate read's index among the archive's `.Plateread` files. Deliberately leaves the fourth
  step column uninterpreted; see [`alf.md`](./docs/alf.md) §8. Line 2 is a run definition, so it is
  re-delimited and handed to `runDefinition.ts` rather than parsed here. On top of those
  durations, `alfThermalProfile()` assembles the run's **thermal profile** — block temperature
  against wall-clock time, each step split into the ramp that got there (`took − hold`) and the
  hold at it, with plate reads as numbered points; see [`alf.md`](./docs/alf.md) §7.6. That is the
  only measurement of ramp cost the instrument produces, and the app plots it under a run's
  Protocol tab.
- **`liveThermal.ts`** — the live block-temperature trace's gaps, and filling them from the
  running run's `.alf`. A gap is two polls far apart on the host's clock *and* the run's (a fast
  simulated instrument moves only the latter), or a run found already going. The report is put on
  `STATUS?`'s elapsed clock — which starts after the lid preheat, the report's before it — by
  matching the (step, cycle) starts both saw and taking the median difference, then clipped into
  the gaps. Pure functions; the Instrument view's `useLiveThermalHistory` decides when to ask.
- **`calibration.ts`** — channel→dye color separation built on top of `.Dcal` data: per-dye
  response curves, a channel×dye calibration matrix, and a solve via `linalg.ts`'s
  pseudo-inverse. The matrix's normalization mode is a conditioning choice only — the solve
  undoes it and reports per-dye RFU, so the mode never changes the scale. The temperature the
  matrix is sampled at is per **plate read**, not per run: constant across an amplification step
  (0.01 °C over 40 reads), and a 30 °C sweep on a melt, where each read gets its own matrix —
  memoized per solver on a 0.1 °C quantum, so a 96-well melt costs one inversion per rung rather
  than one per rung per well (`calibration.md` §2.1). See
  [`calibration.md`](./docs/calibration.md).
- **`linalg.ts`** — the small dense-matrix routines `calibration.ts` needs, chiefly a
  pseudo-inverse via Jacobi eigen-decomposition of the Gram matrix. Both its convergence test
  and its singular-value floor are **relative**, which is what makes the color-separation
  pipeline scale-invariant.
- **`baseline.ts`** — the baseline stage (`threshold.md` §3–§4) of a dye curve's Cq analysis, and
  now three short functions: `baselineRegion()` (begin at cycle 3; end at the last cycle for a well
  with no Cq, or `round(Cq) − 2` for one that has it — both recovered from CFX's own per-well
  baselines), `subtractBaseline()` (ordinary least squares, no smoothing) and `smoothPlateauTail()`
  (the width-3 tail average `LinearBaseLineNormalizedCurveFit` names, which changes the reported
  plateau and nothing else). `endPointRfu()` — the mean of the last five corrected cycles — lives
  here too. Every constant in the module is measured against the instrument's exported results;
  this replaced two onset detectors, a whiteness start-trim, a validation gate and a smoothing
  stage, all of them inferred. See [`threshold.md`](./docs/threshold.md) §A.7 and §3.
- **`threshold.ts`** — the threshold and Cq stages (§5–§6). `baselineNoise()` is the median
  absolute second difference of the corrected curve over the baseline region, scaled to σ: unlike a
  standard deviation or an RMS successive difference it survives being computed over a region the
  baseline doesn't describe, which the first pass of the region search deliberately does.
  `autoThreshold()` is `multiplier × median noise` per fluorophore — the one number in the pipeline
  with no measurement behind it, and known to be the wrong *form* of rule (§5.2); `resolveThreshold()`
  prefers a manual override, which is the only way to reproduce a reference Cq exactly. `computeCq()`
  is measured exactly: two-point linear interpolation on the cycle index, the crossing followed by
  the longest strictly-increasing run, and `T ∈ [min, max]` as the sole gate — narrowed only to the
  cycles the baseline was fitted to describe, since a corrected value before cycle 3 is an
  extrapolation of a line deliberately told not to model the settling transient there, and reading
  a Cq off one produced a Cq of 1.32 for a flat well. There are no quality
  gates at all: the reference applies none, and letting one veto a Cq is what kept this library's
  Cq population from ever matching. See
  [`threshold.md`](./docs/threshold.md) §5–§6, and `packages/core/test/cfxExport.test.ts`, which asserts
  the Cq stage against CFX's own numbers to 1e-9 cycles. `median()` and `stdDev()` live here too:
  they had their own `stats.ts` while `baseline.ts` also needed them, and it does not any more.
- **`analysis.ts`** — the transforms that sit on top of those two: `baselineCorrectCurve()` (one
  curve's baseline, noise and ΔRFU, iterating region against Cq to a fixed
  point), `correctCurveForDisplay()` (the same for a series that will never be quantified — a raw
  channel trace, a dark overlay) and `computeCqTable()`, **the** Cq entry point. `computeCqTable()`
  takes every curve of a run at once in **two passes** — whole-run baselines to get each group's
  threshold, then every curve re-baselined against it and the thresholds re-resolved — and returns
  one entry per well/fluorophore key, carrying the Cq, the threshold it was taken against and the
  end-point RFU.
  It's deliberately batch-shaped: a Cq isn't a property of a single curve — its threshold is the
  median noise of the curves it was computed *with* — so recomputing over a filtered subset yields
  a different, equally defensible answer for the same well. Consumers build the table once over the
  whole plate and filter it for display; see `runAnalysis.ts`'s `computeRunAnalysis`.
- **`melt.ts` / `meltAnalysis.ts`** — the other thing a run's reads can be. A plate-read step whose
  reads *sweep* temperature rather than repeating one is a **melt curve**, and none of the pipeline
  above applies to it: no cycles, no baseline region, no threshold, no Cq. `meltSegments()` finds
  such a step from the read data alone — no protocol, no `.prcl`, no password, and the margin is
  three orders of magnitude (measured: 0.01 °C of span on the amplification step of the committed
  run against 29.88 °C on its melt). `computeMeltAnalysis()` then gives each curve a −dF/dT and a
  melting temperature: Savitzky–Golay smoothing, a central difference, and the tallest interior
  peak refined below the sampling grid by a parabolic fit. A Tm is only called for a curve whose
  fluorescence actually moved — `hasMeltSignal()` — because every curve has a highest point and an
  empty well's is noise. See [`melt.md`](./docs/melt.md), whose Appendix B records the
  signal-to-noise gate that looks obvious and does not work.
  **Two spaces, one derivation.** `computeMeltAnalysis()` is the channel-space form, which needs
  neither a plate nor a password; `meltCurvesFromFluor()` is the same arithmetic over
  colour-separated curves the caller already has — `computeRunAnalysis(…, meltStep).allFluorCurves`
  — so nothing is separated twice. What makes that separation meaningful across a 30 °C ramp is
  that the calibration matrix is sampled at each read's own `BLOCKTEMP` rather than once for the
  step (`calibration.md` §2.1); it does not move the reported Tm (measured: 0.000 °C median shift,
  `melt.md` §A.5), it corrects which share of a channel's reading belongs to which dye.
  **The one format difference is absorbed here**: a Biomeme melt export ships its own derivative,
  so `biomeme.ts` converts it to a per-°C rate on `WellCurve.meltDerivativePerC` and
  `computeMeltAnalysis` reads it where present and derives it where absent. Everything downstream
  sees one derivative and one Tm, which is why there is no melt counterpart to the file-vs-computed
  toggles baseline and Cq have — the file supplies an input to one shared computation, not a
  competing answer.
- **`runinfo.ts`** — a small regex scan over the flat `<KeyValuePairs>` list. No XML
  dependency: the structure is regular and self-closing `<Value />` maps to `""`.
- **`temps.ts`** — pulls temperatures out of the `.Plateread` ICFF index. It matches on the
  field *name* (anything containing `TEMP`) rather than a hardcoded list, so a firmware that
  emits a temperature this code has never seen surfaces it with no code change (there are no
  per-row block temperatures, gradient runs included — `plateread.md` §3). Measured floats
  and int set points are told apart by plausibility (see the module comment).
- **`leds.ts`** — the same name-matched extraction for the six `LEDCURRENT*` fields: each
  optical channel's excitation-LED drive setting, in DAC counts (`RunInfo.xml`'s
  `LEDDACValsCal`), with no invented conversion to milliamps.
- **`pivot.ts`** — transforms run-centric reads into well-centric curves, per-channel dark
  curves, per-field temperature series, and per-channel LED-current series. Also owns well
  coordinates as text: `wellLabel`/`wellKey`, their inverse `parseWellLabel`, and
  `parseWellSelection`, which reads a human-written well selector (`A1,C4-E8`, ranges meaning
  rectangles) into keys — the form the web app's `#wells=` link carries.
- **`pltd.ts`** — decodes `.pltd` plate-definition entries into a typed `PlateDefinition`
  (`zpcr.plates()`): each `.pltd` is a single-entry ZIP whose payload is ZipCrypto-encrypted
  and DEFLATE/DEFLATE64-compressed, wrapping a `<platesetup2>` XML plate map. See
  [`pltd.md`](./docs/pltd.md). `fflate` covers neither ZipCrypto nor DEFLATE64, so those are
  handled in-house by **`zipcrypto.ts`** (traditional PKWARE decrypt) and **`inflate.ts`**
  (a small DEFLATE/DEFLATE64 inflater) — no new runtime dependency.
- **`zipsingle.ts`** — the single-entry-ZIP container parse (central-directory driven, both
  container variants) shared by `.pltd`/`.prcl` and `.pcrd` — see `pltd.md` §1/`pcrd.md` §1.
- **`xmlLite.ts`** — minimal hand-rolled XML scanning shared by every CFX XML payload: attribute
  parsing, entity unescaping, and `splitElements()`, a depth-tracking child-element splitter
  used to walk a large `.pcrd` document one level at a time (root → `runData` →
  `plateReadDataVector` → each `plateRead`) without a full DOM parse.
- **`pcrd.ts`** — decodes a `.pcrd` (see `pcrd.md` and "Two input formats" above) into a `Zpcr`.
  Shares its container/decrypt/inflate path with `pltd.ts` via `zipsingle.ts`/`zipcrypto.ts`/
  `inflate.ts`; its own code is XML traversal (`xmlLite.ts`) to build `PlateRead[]`, the
  embedded plate, and `protocolText` — `Zpcr.archive` is a trivial empty stub (see above).
- **`zpcr.ts`** — orchestrates the above into the public `Zpcr` object (the `.zpcr` path;
  `pcrd.ts` builds the equivalent object directly for `.pcrd`).
- **`fileKind.ts`** — the accepted encodings (`FileKind`) and what each one *is*
  (`fileCategory()`: a run, a plate map, a thermal protocol or a run report; `fileKindDescription()`: a one-line
  "Category: what it is" string, e.g. `"Plate: Bio-Rad format"`). No bytes: it exists so consumers
  stop re-deriving "a `.pltd` and a `.plt.csv` are both a plate" from file extensions. The web
  app's file-chip icons and which half of an experiment a file can be attached as are both driven by
  it, and its hover cards and per-file overview show `fileKindDescription()` verbatim.

## Two output shapes

Both are provided because they serve different consumers:

1. **Run-centric** (`Zpcr.reads`) mirrors the files 1:1 — an ordered array of reads, each
   holding the full well grid with all four floats (mean/std/min/max). This is lossless and
   is the canonical representation.
2. **Well-centric** (`Zpcr.curves()`) pivots into per-well, per-channel mean-fluorescence
   arrays aligned to cycle number — directly plottable amplification curves. It is derived
   on demand from the run-centric data, so there is no duplicated source of truth.

## Low-level archive API

Every `.zpcr` entry that carries structure now has a typed decoder and a visualizer — the last
was the `.alf` run report (`alf.ts`); what's left is one-line text like `ProtocolName.txt`, which
needs none. The low-level facade stays regardless: `Zpcr.archive` lets the UI show the raw
`bytes`, decoded `text`, or a
canonical `hexDump` of any real archive entry. This means the app can present *something*
useful for every file from day one, and new typed parsers can be layered in without changing
the low-level contract. This is `.zpcr`-only — a `.pcrd`'s `archive` is empty by design (see
"Two input formats" above); its raw exploration is a real XML tree, not a file list.

## Coordinate convention

Wells are addressed as `(channel, row, col)`:

- `channel` 0–5, scan order. The channel→dye mapping itself lives in `.Dcal` calibration
  files (`PRIMARYCHANNEL`), not `.Plateread` — see [`dcal.md`](./docs/dcal.md).
- `row` 0–7 = plate rows A–H; `row` 8 = the reference row.
- `col` 0–11 = plate columns 1–12.
- Flat WELLDATA index: `channel * 108 + row * 12 + col`.

## Tooling

- **`tools/cfx.mjs`** — a CLI over a live instrument (`info`, `status`, `ls`, `get`, and `--trace`
  for the raw message log). Needs the optional `usb` dependency and a built core. Every subcommand
  is a named `CfxDevice` operation; there is no "send this command line" escape hatch, in the CLI
  or the library (`usb.md` §10).
- **`tools/zpcr.mjs`** (`node tools/zpcr.mjs <run> results|curves|melt`, where `<run>` is a `.zpcr`,
  a `.pcrd` or a `.bmrun` — one boundary for all three, as `parseRun` is in the app) — `results` prints a run's
  results table (the web app's Curves view Table mode / CSV download) to stdout; `curves` writes
  the amplification curves as a PNG, the Curves chart's Relative view with its colors, its dark
  background and a ring at each Cq, filtered by `--wells`/`--rows`/`--cols`/`--fluors`; `melt`
  writes the melt chart over the same selection — −dF/dT against temperature, a marker at each
  Tm — defaulting to the run's first melt step. Both take their
  numbers straight off `@zpcrweb/core`'s `computeRunAnalysis`/`buildAnalysisRows`/`analysisCsv`,
  so the tool itself is wiring (argv parsing, the `secrets.json` password fallback, well
  selection) and nothing else — it touches no Cq, threshold, baseline or color.
  The picture is drawn by the app's own chart module rather than by a second copy of it
  (`tools/chartshot.mjs`): esbuild bundles `buildChart` and uPlot into one self-contained page,
  headless Chrome renders it from a `file://` URL with the curves injected as JSON, and the
  result is captured as a PNG. Rebuilt every run, so it cannot drift from the chart it mirrors —
  which is the same rule the analysis follows above, applied to pixels. The cost is that
  `curves`, unlike `results`, needs Chrome and the web app's source; `results` stays plain `node`
  over a built core the way `cfx.mjs` is.
- **Vitest** for tests — isomorphic, fast, and ready for a future browser-mode test run.
- **tsup** for builds — emits dual ESM + CJS plus `.d.ts` from a single entry point. The web app
  deliberately does not consume this output (see [Why the web app imports core's
  source](#why-the-web-app-imports-cores-source)), so `npm run build` at the repo root is the
  only thing that exercises the packaged artifact.
- **TypeScript** in `strict` mode with `noUncheckedIndexedAccess`.

## Dependency policy

Runtime dependencies are added only when the alternative is re-implementing a well-solved,
security-sensitive primitive (compression). Everything else — binary parsing, XML scanning,
hex formatting — is hand-written and tested. New runtime dependencies should clear the same
bar.
