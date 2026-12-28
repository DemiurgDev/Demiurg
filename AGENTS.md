# Demiurg: instructions for coding agents

Demiurg is a local-first worldbuilding tool: set up a star system, paint a planet, draw
countries, browse the world as a 3D globe in Obsidian. TypeScript, Vite, Three.js, no UI
framework; it runs in the browser, in an Electron shell (`electron/`) and as an Obsidian
plugin (`plugin/`). Its core is an Earth-calibrated 1D climate model.

- Decisions and module layout: `docs/ARCHITECTURE.md`
- Work plan, one brief per milestone: `docs/ROADMAP.md`, `docs/milestones/M<n>.md`
- Where things live: `docs/CODEMAP.md` (generated)
- Calibration results and anchor values: `CALIBRATION.md`

## Hard rules

1. **Never read or write the owner's real Obsidian vault** (its path is in `CLAUDE.local.md`,
   which is not tracked), and never call the Obsidian CLI. Plugin work uses `test-vault/` inside this repo only, or the temp copy
   of it that `npm run -s obsidian:smoke` makes.
   **Never start the Obsidian in `.cache/obsidian` directly, and never open an
   `obsidian://` link through the system** (`start`, `Invoke-Item`, a second launch by
   hand). An unshielded copy makes itself the target of all `obsidian://` links on this
   account and shares one named pipe with the owner's Obsidian, so a link reaches the real
   vault. Only `scripts/lib/obsidian-sandbox.mjs` starts it, with the shim that closes both.
   Its renamed app archive makes only the sandbox's temp profiles fail closed: started by
   hand, the cached copy uses the owner's profile folder, whose own update archive it can
   run, unshielded and on the real vault.
2. **Ask the owner briefly before big decisions**: a new library, a structural change, a
   change to the world file format.
3. **Physical honesty.** Every assumption is visible in the UI (source badges in
   `src/ui/schema.ts`, the assumptions view). Every derived layer says what it does not
   capture.
4. **The calibration is not yours to change.** `MODEL_DEFAULTS` in `src/model/params.ts`
   were fitted against Earth. Model changes must leave `npm run check` green with
   unchanged calibration results, unless the owner has decided on a recalibration.
5. **No large downloads without approval**: Electron, a sandboxed Obsidian, datasets. See
   "Waiting for the owner" in the roadmap.
6. **Language.** Docs, new code comments and commit messages are English. UI text is
   written in German and wrapped in `t()` with an English entry in `src/i18n/en.ts`
   (`npm run -s i18n:check`; it covers every `.ts` file under `src/ui`, `src/editor`,
   `src/three` and `plugin`, plus `src/main.ts`). The model writes no sentences: it returns
   codes, worded in `src/ui/model-text.ts` (constellation flags: `src/ui/constellation.ts`).
   Talk to the owner in German.
7. **Git.** Commit only when the owner asks, one commit per finished piece of work. Never
   push, never add a remote.

## Work cheaply

Tokens are the budget. The tools below exist so that you do not read what you do not need.

- **Find code through the map**, not by opening files: `docs/CODEMAP.md`, or single
  entries with `npm run -s map -- <path-fragment>`. Open a source file only for the range
  you will change. The big legacy files (`analysis.ts`, `schema.ts`, `charts.ts`,
  `orrery.ts`) are expensive on every read.
- **Ask the model through the CLI**, never through throw-away test files:
  `npm run -s sim -- …`.
- **After every edit** `npm run -s check -- --fast`. **Before saying "done"**
  `npm run -s check`, and `-- --full` after UI changes.
- **Read the UI as text first** (`npm run -s smoke -- --tab klima --text`). Take a
  screenshot only when layout matters, and read one PNG, not all of them.
- **Never read data files into context**: `*.world`, `tests/golden/*`, `dist/*`,
  `package-lock.json`. Use the inspecting CLI or the test that compares them.
- **Goldens** (`tests/golden/<preset>.json`) pin the result of a full model run
  (`analyze()`) of the four presets: band tables and key scalars readably, every other
  result field as a checksum. Not pinned: text (names, notes, warnings), timings, and model
  functions that `analyze()` does not call (the list is in `scripts/lib/golden.ts`).
  Never open them: `npm run -s golden` says per preset whether a fresh run is `identical`,
  and `npm run -s check` runs the same comparison (`tests/golden.test.ts`). Only
  `npm run -s golden -- --update` may rewrite them, and only for a change of model output
  the owner has decided on (a new result field counts: it shows as `golden missing` lines).
- **One milestone per session.** Read only that milestone's brief, plus that milestone's
  block in `docs/OPEN.md`. Stay inside it and note everything else under "Notes" in the
  brief. Whatever still needs a fix, a check or a decision afterwards also gets one line
  in `docs/OPEN.md`; delete a line there when its item is done.
- New modules stay under about 300 lines and start with a header comment that states the
  contract.

## Commands

Always with `-s`, which drops npm's banner lines.

| Command | What it does |
|---|---|
| `npm run -s check -- --fast` | typecheck, layering, quick tests (~2 s); rewrites the code map |
| `npm run -s check` | adds the slow model tests, the goldens and the build (~15 s) |
| `npm run -s check -- --full` | adds the headless browser smoke test (~20 s) and the Electron shell test (`app`, ~20 s, hidden window, temp dirs) |
| `npm run -s check -- --only test --verbose` | unfiltered output of one step (diffs of failing tests) |
| `npm run -s map -- model/ebm ui/store` | print only the code-map entries of matching files |
| `npm run -s sim -- --preset earth` | one model run as an 8-line summary (line 2: year, flux, star, distance; `flag` lines when the constellation leaves the model's range); presets `earth ring guest sky` |
| `npm run -s sim -- params --filter ring` | discover parameter paths for `--set` |
| `npm run -s sim -- --set sun.luminosity=1.05,planet.obliquityDeg=30 --no-guest` | a run with overrides |
| `npm run -s sim -- --preset earth --star 0.8 --au 0.64` | another constellation: `--star M` sets the mass and the main-sequence luminosity M⁴, `--au A` the distance; `--set sun.massMsun=…,sun.luminosity=…,planet.semiMajorAU=…` sets them one by one |
| `npm run -s sim -- margin --preset earth` | distance to the snowball threshold and tipping luminosity |
| `npm run -s sim -- scan planet.obliquityDeg=25:35:2.5 --margin` | parameter scan (two scan arguments give a grid) |
| `npm run -s sim -- stability --preset ring` | tipping-threshold table of the Stabilität tab (~40 s; `--x`, `--values 25,35`) |
| `npm run -s sim -- --world tests/fixtures/earth.world` | a run from a `.world` file: its parameters, and its map when `planet.landMode` is `map` (else add `--set planet.landMode=map`); works with every command |
| `npm run -s sim -- stations --world tests/fixtures/earth.world` | 2D temperature fields against the weather stations of `config/stations.json`: January and July per station, RMSE, timings; `--fetch land=KM,sea=KM` tries other continentality lengths; `--write` regenerates the table in `CALIBRATION.md` and `config/stations-result.json` (needed after any change of model or field output; a test compares them) |
| `npm run -s sim -- moisture --world tests/fixtures/earth.world` | moisture index and dry zones (experimental, `src/climate2d/moisture.ts`) over the Earth regions of `config/moisture-regions.json`: mean index and march, share of desert and steppe, dry or wet as on Earth, land share per zone; `--opt dryFloor=0.2,mixDeg=6` tries other assumptions; `--shot` writes both layers to `.shots/moisture-index.png` and `.shots/moisture-zones.png`; `--write` regenerates the table in `CALIBRATION.md` and `config/moisture-result.json` (needed after any change of model, field or moisture output; a test compares them) |
| `npm run -s sim -- --help` | the rest: `profile`, `checkpoints`, `--json`, `--every` |
| `npm run -s i18n:check` | every `t('…')` in the UI files (see rule 6) has an English entry, and they hold no user text outside `t()` (~0.3 s) |
| `npm run -s docs` | documentation checks (also in `tests/docs.test.ts`): the limits sections of `README.md` and `README.de.md` match `src/ui/assumptions.ts` (`-- --write` regenerates them), relative links, no local path or vault note name in a published file, licence (~0.5 s) |
| `npm run -s screenshots` | the README pictures in `docs/img/{en,de}/`, made from the built app (~1 min, needs a current build) |
| `npm run -s smoke -- --lang en` | smoke test with `?lang=en`; tab bar, header and sidebar must hold no German stop-list word, and a run over all tabs includes the `tabs` check (a few minutes); `--sidebar` prints the sidebar text of each preset |
| `node scripts/lib/smoke-tabs.mjs de dist/index.html OUT.txt` | dumps the UI text outside the sidebar (a few minutes; `en` for English), to compare two builds: a translation must not change the German text |
| `npm run -s smoke -- --page fine` | only the checks on a page of their own: `flow` (start screen, random world, the four steps, in German and English; ~9 s), `sidebar` (every preset with the parameter states that raise each warning, and fails if one is missing; no German word in the English sidebar), `tabs` (every tab and control outside the sidebar, no German word in English; a few minutes), `lang` (the language switch in the header; ~3 s), `fine` (2880×1440 grid: refine, brush and sea-level frame times, draft, texture limit; ~12 s), `docs` (new, open, save, draft; ~7 s). They assert times: run no other browser test beside them |
| `npm run -s golden` | fresh run of each preset against its golden (~2 s): `identical`, `within tolerance`, or `DIFFERS` plus the first differences |
| `npm run -s smoke -- --tab klima --preset erde --text` | visible text of one tab of the built app (first 1200 characters); `--find "TEXT"` prints from the first occurrence of TEXT instead |
| `npm run -s smoke -- --tab globus --preset erde --shot` | screenshot to `.shots/`; needs a current build |
| `npm run -s world -- inspect <file>` | summary of a `.world` file (grid, entries, land share, regions, seed, layer registry, unknown content, input hash); `validate`, `png`, `new`, `refine` (the same world on 2880×1440 cells, `--out FILE`) via `--help` |
| `npm run -s fixture:earth -- --check` | rebuild the Earth test world from the raw ETOPO grid in `.cache/etopo/` and compare with `tests/fixtures/earth.world`; `--fetch` downloads the raw grid (4.2 MB, NOAA; owner approval) |
| `npm run -s calibrate -- --report --margin` | the Earth calibration as a table: every target of `config/calibration-targets.json` with the model's value and miss (~0.5 s; `--margin` adds Earth's snowball margin, ~3 s); `--set nu=9,…` tries values; `--search --params nu=3:12,… --hard brief` searches offline into `.cache/fit/` (seeded, ~4 min per 1500 runs) |
| `npm run -s targets:cru -- --all` | zonal land temperatures per 10° band from CRU CL v2.0 in `.cache/cru/` (owner-approved download, 13.5 MB; URLs in `--help`); `--write` regenerates the `cru` entries of `config/calibration-targets.json` |
| `npm run -s fixture:land -- --check` | the 18-band land table of `src/model/earthLand.ts` against the Earth fixture (`identical` or the differing bands); without `--check` it rewrites the table (changes model output) |
| `npm run dev` | Vite dev server (preview configuration `demiurg`) |
| `npm run app` | build renderer and shell, start the desktop app (Electron); `npm run app -- <file.world>` opens a file. Never point it at the owner's vault |
| `npm run -s obsidian:smoke` | the plugin inside a real Obsidian 1.16.2 (~7 s, Windows only, window off the screen; run it after every change in `plugin/` or `src/globe`): builds the plugin, then real mouse clicks, follow mode, `Notiz anlegen`, an `obsidian://` link, reload of the world file. Not part of `check`. Needs `.cache/obsidian` (383 MB; `--fetch` downloads 250 MB, owner approval); `--fine` refines the temp vault's world to 2880×1440 first; `--shot` writes `.shots/obsidian.png`, `--show`, `--keep` |
| `npm run -s app:smoke -- --build` | the Electron end-to-end test alone (stubbed dialogs, temp user-data dir); `--show`, `--keep`; `--exe release/build/win-unpacked/Demiurg.exe` tests the packaged app |
| `npm run -s release:dry` | builds every release file into `release/artifacts/` and checks names, sizes, versions, contents and both workflows; the browser test of the HTML file runs before the packages are built (it asserts times), the test of the packaged app at the end (~4 min, Windows; uploads nothing); `--no-smoke` (~1 min), `--tag x.y.z` |
| `npm run -s version:sync` | the version of `package.json` into both `manifest.json` and `versions.json` (a test fails when they differ) |

Tab ids: `klima stabil pruef gastring globus karte orrery himmel monde annahmen`. Exit codes: 0 ok,
1 failed, 2 wrong usage. Failed steps print only the relevant lines. In Windows PowerShell
5.1 `npm` may be blocked by the execution policy; use `npm.cmd` or Git Bash. If a tool's
output is not enough, fix the tool rather than working around it.

Directories of the Obsidian test (observed 2026-12-23): the program in
`.cache/obsidian/obsidian-installer/win32-x64/Obsidian-1.16.2/` (unpacked, not installed);
per run a profile `%TEMP%\obsidian-launcher-config-*` (passed as `--user-data-dir` to all four
processes; Obsidian's settings, log and caches, and `sandbox.log` of the shim) and a vault
`%TEMP%\demiurg-vault-*` (a copy of `test-vault/`). Both are deleted at the end; after a killed
run they may stay and can be deleted.

## Layout and layering

`src/model` (pure: climate, orbit, sky) ← `src/worker` ← `src/ui`, `src/three` (the app).
`scripts/` holds the dev tools, `tests/` the Vitest suites, `config/` data read by the
model. Planned directories and their import rules are in the module table of
`docs/ARCHITECTURE.md`; `npm run -s map -- --check` enforces them. A `src` directory
without a rule fails that check: a new directory first gets a row in the table and in
`RULES` (`scripts/codemap.mjs`). The pure directories (`src/model`, `src/world`,
`src/map`, `src/climate2d`) are also typechecked without DOM (`tsconfig.core.json`);
`performance` is the only host global they may use, and a new one is a line in
`types/core-env.d.ts`, never a `declare`, `@ts-ignore`, `/// <reference>` or
`globalThis` in a pure file (the check refuses those).

## Conventions

- TypeScript strict; no UI framework; no new runtime dependency without approval.
- Colours only from `src/ui/colors.ts`; numbers shown to users go through the locale
  formatter.
- Physics tests assert against documented anchor values, not against whatever the code
  currently returns.
- Test hooks stay stable: `data-tab`, `data-preset`, `window.__app`.
- Project agents (`builder`, `verifier`), the `/milestone` skill and the saved `milestone`
  workflow live under `.claude/`.
