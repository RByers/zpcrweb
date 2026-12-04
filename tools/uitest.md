# `uitest.mjs`

Headless-Chrome browser assertions for the behavior nothing else can catch: the core Vitest suite
has no DOM, and a screenshot has no interaction. Everything checked here is a real regression risk
that otherwise fails silently.

## Usage

```sh
npm run test:ui
node tools/uitest.mjs
```

Exits non-zero on any failure. It takes ~100s and needs Chrome, so it is deliberately **not** part
of `npm test` — the core suite is dependency-free and runs in seconds.

## What it covers

URL-hash routing and back/forward, password handling (including that the secret never lands in the
address bar), the rail chips' interaction contract, the Curves table's sort and filter behavior,
threshold drag handles and Cq markers, the protocol editor's click-to-edit / insert / delete / undo
contract, the plate editor's selection and clipboard behavior, the `.alf` run report's derived
columns, run staging and naming, view selection per file kind, file closing and IndexedDB cleanup,
that no click target's label can be selected by a double-click (`clickTargetSelectChecks`, a sweep
of every view's computed styles), and the disk-backed folder route — whose directory picker cannot be driven from CDP, so an
origin-private (OPFS) directory stands in for it.

It also runs a **whole experiment on a simulated instrument** (`mockInstrumentChecks`): a real
connect is tried and fails (a click from script carries no user gesture, so the WebUSB picker
refuses), the **Fake device** that failure offers connects to the emulated CFX96, its speed is set
to Max, and it starts a pending experiment, and the checks follow the run to its end — the live thermal chart
redrawing, each plate read being pulled as it lands, the finished `.zpcr` in the file bar and in
IndexedDB, complete, with its readings drawn in the Curves view. Then the two interruptions:
disconnecting mid-run and reconnecting to find the same run still cycling, and stopping a run that
is under way. Last, the files panel: listing the seeded `Real-Time Data` and opening a 400 KB run
from it, a download that arrives in several messages. Nothing else here exercises the Instrument view past the point where Start appears.

Max speed is what makes that affordable. The simulated instrument has no clock in that mode: the
run advances one step per status poll, so a three-cycle experiment is a dozen polls rather than the
twenty minutes of wall time its protocol describes, and every wait stays a wait on state. The
experiments themselves are built at test time from core's own calls, like the other fixtures here —
a protocol, a plate and a name, with no results, which is the one state Start is offered for.

The run the instrument produces arrives as a file of its own rather than merged into the experiment
it was started from: the emulator replays a recording and carries that recording's `RunInfo.xml`
verbatim, so the run identifies itself as the recording. The checks assert that the run landed,
complete and readable, and deliberately not what it ended up called.

## When to run it

Run it before committing a change to any of these (paths under `apps/web/src/` unless marked
core, which is `packages/core/src/`), and add to the list when you add a check:

- **Routing and secrets:** `state/urlHash.ts`, `state/useHeaderFit.ts`, `state/pltdPassword.ts`;
  view selection; `components/ViewSelector.tsx`, or `App.tsx`'s
  `enabledViewsFor`/`selectFile`/`defaultViewFor` (where opening a file lands, per kind) or its
  `pendingLanding`; `components/KindFilter.tsx` (or core's `fileKindFromName`).
- **Curves:** `components/curves/ChipBar.tsx`, `CurveTable.tsx`, `CqRange.tsx`, `CurveChart.tsx`,
  `ThresholdSection.tsx`, or `lib/uplot/chart.ts`'s Cq markers (the rings are drag handles for a
  curve's threshold); `components/curves/WellMatrix.tsx` or `WellTypeBar.tsx` (the well grid, its
  sample-type quick selectors, and the ring a hovered curve puts on its own well — see
  `CurveChart`/`MeltChart`'s `onHoverWell`).
- **Melt mode** (which plate-read step counts as a melt, and what the Curves view swaps out for
  one): `components/curves/MeltChart.tsx`, `MeltTable.tsx`, `lib/uplot/meltChart.ts`, core's
  `melt.ts`/`meltAnalysis.ts`; the View toggle drives a melt in both spaces, so also core's
  `runAnalysis.ts` `stepTemperatures`/`DyeSolver.matrixAt` and `calibration.ts`'s
  `interpolateResponse` (what a color-separated melt is solved with). `CurvesView.tsx`'s
  `MELT_CHANNEL` or its `meltChannels`/`meltHiddenFluors` (a melt has its own series selection and
  opens on the green channel — an edit leaking between the two steps is invisible in a
  screenshot), or its `displayLabelForFluorCurve` and the `displayLabel` that carries it through
  `lib/uplot/chart.ts`/`meltChart.ts` (what a curve of a two-dye target is called).
- **Instrument:** `components/instrument/InstrumentRun.tsx`, `InstrumentRail.tsx`,
  `state/useRunStaging.ts`, `state/useRunNaming.ts`, `state/useRunWatch.ts`;
  `state/useCfxDevice.ts`'s `cancelRun`/`setRunPaused` (or core's `usb/device.ts` `cancelRun`);
  core's `usb/session.ts` or `usb/runFollower.ts` (the hooks above them are shells, so a change
  here is a change to the Instrument view); `state/mockInstrument.ts` or core's `usb/emulator/`
  (the Fake device — `mockInstrumentChecks` is the only coverage the Instrument view has past the
  point where Start appears); `lib/protocolSource.ts`; `lib/experiment.ts` (or core's
  `experiment.ts`); core's `runDefinition.ts`; core's `experimentArchive.ts` or `App.tsx`'s
  `runViews`.
- **Files, folders and storage:** `state/fileContent.ts` (or `state/db.ts`'s `StoredFile`, or
  `useZpcrStore.ts`'s `addRunArchive`); `state/diskFolders.ts`, `state/useDiskTree.ts`,
  `components/FolderSection.tsx`, `components/DropZone.tsx` (the disk-backed folder route — the
  picker can't be driven from CDP, so `folderChecks` substitutes an OPFS directory); `lib/github.ts`,
  `state/githubRepos.ts`, `state/githubToken.ts` (a repository as a folder and the
  `#github=`/`#githubToken=` link — `githubChecks` answers `api.github.com` itself with
  `stubGithubApi`);
  `lib/samples.ts`, `apps/web/vite.config.ts`'s samples plugin or `App.tsx`'s welcome-screen test
  (`sampleFolderChecks`); `components/FileBar.tsx`, `FilesTableView.tsx`, `CloseFileButton.tsx`
  (closing a file is what removes it from IndexedDB — see `useZpcrStore.ts`'s `closeFile`);
  `components/FileIcons.tsx` (or core's `fileKind.ts`); `lib/cloneName.ts` or `App.tsx`'s
  `cloneActiveFile`; `state/writeThrottle.ts`; `state/useZpcrStore.ts`'s
  `modifiedIds`/`markDownloaded`/`setProtocolText`/`pendingWells` (the `#wells=` link, with core's
  `parseWellSelection`), its settings seeding or `fileKind`.
- **Raw views:** `components/views/StandaloneRawView.tsx`, `components/views/RawFilesView.tsx`
  (its download button — Hex saves the entry's bytes verbatim), `components/raw/DecodedView.tsx`'s
  `ProtocolDecoded`, `components/raw/DecodedUsbTraffic.tsx` or core's `usbTrafficDecode.ts`
  (`usbTrafficViewChecks`), `components/raw/DecodedAlf.tsx`.
- **Protocol:** `components/protocol/` (the editor) or core's `protocolBuilder.ts`;
  `components/views/StandaloneProtocolView.tsx`, `components/protocol/ThermalProfileChart.tsx`,
  `lib/uplot/thermalChart.ts`, `components/views/ProtocolView.tsx` or core's `alf.ts`.
- **Plates:** `components/plate/PlateEditor.tsx`, `PlateEditPanel.tsx`, `usePlateSelection.ts`,
  `PlateViewer.tsx`'s selection props or its `gridRef` (the grid takes focus on a click, which is
  what lets the keyboard reach it); `lib/fluorColors.ts`'s `KNOWN_FLUORS` (the dye menu);
  `components/views/PlatesView.tsx`; `state/useZpcrStore.ts`'s `setRunPlateText` or
  `setPlateText`; core's `plateEdit.ts`/`plateClipboard.ts`.
- **Overview:** `components/views/OverviewPanel.tsx`, `OverviewPlateSection.tsx`,
  `OverviewView.tsx`'s completeness banner or core's `runCompleteness`/`expectedPlateReads`.
- **Click targets:** giving something a `cursor: pointer` that isn't a `<button>`/`<summary>`
  (`theme.css`'s `user-select` rule, swept by `clickTargetSelectChecks`).

## Writing a check

**Wait for the state you are about to assert on, never for a number of milliseconds.** A `sleep`
long enough to be safe on a loaded machine is dead time on every run, and one short enough to be
quick is a flake — the suite has been both. Write checks in [`harness.md`](./harness.md)'s waiting
vocabulary, plus:

- `clickTab` / `clickButton` / `clickUntil` — click a control that may not have rendered yet.
  `element?.click()` on a control React hasn't drawn is a silent no-op, and the caller then times
  out on a view it never asked for.
- `flushWrites(cdp)` instead of waiting out a write-behind interval (`writeThrottle.ts`,
  `analysisPersist.ts` — up to 60 s). Add no test-only hook to the app; the production
  `visibilitychange` listener is the hook. The flush is started, not awaited, so **wait for the
  write to land** before reloading or asserting on storage: `storedEntryText` / `catalogRecord`
  read the entry or catalog row it writes. A reload that beats the write aborts it.
- `reloadAt(cdp, url)` — a real reload. `Page.navigate` to the same URL with a different
  `#fragment` is a same-document navigation that keeps everything in memory, so a "survives a
  reload" check written that way passes whether or not anything was stored.

**Every wait that gives up fails the run.** `waitValue` and `waitStable` return rather than throw,
so the `check` after them can report what it saw — but the timeout is recorded, and `uitest` turns
each into a failed check at the end, with no quiet mode: a wait for something that never arrives
is a broken test *even when the check after it passes*, and costs the full timeout on every run
(two such waits hid here for months, at 8 s and 10 s a run, behind green checks). Give every
`waitValue` / `waitStable` a `what:` — the failure is named after it. If a wait might legitimately
not arrive, it is a negative assertion, not a wait.

A fixed `sleep` is right for exactly two things, and says which in a comment:

- a **negative** assertion — nothing happened, so there is no state change to wait for;
- **pacing an input**, where the gap between two events is what's simulated (a drag's intermediate
  mouse moves, which arrive coalesced into one jump without it).

Anywhere else, either the observable hasn't been found yet or a `flushWrites` was missed. "Nothing
on screen changes" is not a third case: IndexedDB is readable from a check (`catalogNames`), and a
record appearing or being deleted is an observable like any other.

**Exactly one check waits out a real rate limit**, in `folderChecks`: "An edit in the app is
written back to the real file on disk". Since `flushWrites` short-circuits the timer everywhere
else, that one has to prove the timer fires at all. Leave it slow.

Add new checks to this suite (and `harness.mjs`), not a third script. Rail hover ("peek") needs a
real `Input.dispatchMouseEvent`; see harness.md, "Gotcha: hover".

Fixtures that only exist to be a shape (a `.prcl.txt` the editor can hold, a plate CSV, a duplicate
of a sample under a different size) are written at test time under `tools/.uishot/`, not committed:
the point is the text form this app writes, not a captured artifact.

## Requirements

Node, the system Chrome, and the samples in `samples/`. It also needs `cfxPassword` in the
local `~/.secrets/zpcrweb/secrets.json` (outside the repo; every checkout and worktree reads the
same file) — the password checks can't run without it, so the script says so and exits rather than
pretending to pass.

Before anything is spawned it runs `buildCore()`, so a stale `packages/core/dist/` surfaces here
with a real reason rather than hundreds of checks later as a missing export.
