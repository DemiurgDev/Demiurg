# Demiurg architecture

Demiurg is a local-first worldbuilding tool: set up a star system, paint a planet, draw
countries, and browse the world as a 3D globe inside Obsidian. It grew out of a climate and
sky tool for one fantasy world; the Earth-calibrated climate model is its core.

Decisions of 2026-12-19. They come from three independent design proposals (lean-first,
risk-first, user-first) and a fact-checking review. Every decision names the condition under
which the rejected alternative becomes right. The work plan is in [ROADMAP.md](ROADMAP.md).

## The product in three stages

1. **Constellation.** World size, star, distance, day and year length, orbit shape, axial
   tilt, guest stars, ring, moons. The effect of the stars is computed; they need not be
   shown as bodies.
2. **Map.** Paint land, ocean and elevation directly on the globe. Climate consequences are
   computed only when the user presses "Neu berechnen" / "Recompute".
3. **Countries.** Draw regions and link them to Obsidian notes. Inside Obsidian the plugin
   is a 3D view of the world; following a link turns the globe to that country.

## Principles

- **Physical honesty.** Every assumption is marked in the UI, the model stays calibrated
  against Earth, and every derived 2D layer says what it does not capture.
- **Recompute is explicit.** Map edits only mark results as stale. Nothing recomputes while
  painting.
- **Pure core.** Model, world document, map and 2D climate code are DOM-free and run in
  Node. Everything important is testable without a browser.
- **Built by agents in small sessions.** Small modules, narrow interfaces, one milestone per
  session, each with a verification an agent can run alone. See [AGENTS.md](../AGENTS.md).
- **The owner's Obsidian vault is never touched** by development or tests. The plugin is
  developed against `test-vault/` inside the repo.

## Decisions

### App shell: Electron around the unchanged web build

The renderer stays a plain browser app; the single-file `dist/index.html` remains the smoke
test target and a fallback download. `electron/main.ts` and `preload.ts` stay under ~200
lines: `contextIsolation`, `sandbox`, no `nodeIntegration`, one narrow IPC `FileStore`
(open, save, saveAs with temp-plus-rename). Electron was the owner's choice: Node `fs` saves
in place into a vault folder, it is the same Chromium as Obsidian, and Playwright can drive
it (`_electron.launch`).
*Alternative:* Tauri 2 if the ~100 MB download becomes the main complaint; web-only if the
unsigned-installer warning blocks adoption.

### Module layout (one npm package, several entry points)

| Directory | Role | May import |
|---|---|---|
| `src/model` | climate, orbit, sky (exists, stays in place) | `src/model`, `config/*.json` |
| `src/world` | world document, container, migrations, hash | pure dirs, `fflate` |
| `src/map` | grid, brush, undo, compositor, regions, refinement, random terrain | pure dirs |
| `src/climate2d` | map → model inputs, continentality, downscaling, moisture | pure dirs |
| `src/presets` | named parameter sets (demo worlds) | pure dirs, `src/presets` |
| `src/worker` | runs the model off the main thread | pure dirs, `src/worker` |
| `src/globe` | `GlobeViewer`: three.js only, no store, no app UI | pure dirs, `three` |
| `src/ui`, `src/three`, `src/editor`, `src/io`, `src/i18n` | the app | everything above |
| `electron/` | desktop shell | `src/io` contracts only |
| `plugin/` | Obsidian viewer | pure dirs, `src/globe`, `obsidian`; of the app only the leaf files `src/ui/colors.ts`, `src/i18n/t.ts`, `src/i18n/en.ts` (owner, M13) |

"Pure dirs" are `model`, `world`, `map`, `climate2d`: no DOM, no three.js, no store. The
rules are enforced by `npm run map -- --check` (part of `npm run check`), which also fails
for a `src` directory that has no row here. Each directory exports through `index.ts` with a
short contract header, so an agent loads one directory per session.
*Alternative:* moving `src/model` under `src/core/` only if the repo is split into packages.

### World file: `Name.world`, a ZIP container

Written with `fflate` (sync, 8 kB, identical bytes in Node and Chromium):
`manifest.json` (format `demiurg-world`, `formatVersion`, `minReaderVersion`, grid, the list
of entries written), `world.json` (the world's parameters, with the calibrated model
constants stored only where they deviate from `MODEL_DEFAULTS`, so a recalibration reaches
existing worlds; sea level; region table
`{index, id, name, color, kind?}`; `retiredRegionIds`, the ids of deleted regions, only when not empty, so an
id is never handed out twice, owner decision 2026-12-21), `layers/elevation.i16` and `layers/regions.u16` (row-delta
coded, two byte planes), `cache/climate.json` (band tables, the continentality weight w, input hash, model
version; opaque to the container, layout in the header of `src/climate2d/cache.ts`; written on save when the
shown climate belongs to exactly this world, about 0.1 MB for the Earth map). A pure `migrate` chain, one committed fixture per format version that must
load forever (`tests/fixtures/v1-mini.world`), unknown entries and unknown JSON keys at any
depth are kept, entry CRCs are verified, and every read failure is a typed `WorldError`.
A file whose `minReaderVersion` is newer than the reader is refused with a message (`too-new`); a newer `formatVersion` with a readable `minReaderVersion` opens flagged (`DecodeResult.newerVersion`) and the app keeps it read-only (M8).
Implemented in `src/world` (M3); the format is described in `FILEFORMAT.md` and in the header of
`src/world/container.ts`.

**Seed and origin (M27).** Each world has one `seed` in `world.json`. A module that generates content derives its
random numbers with `streamSeed(seed, module, entity, tick)` (`src/world/seed.ts`), never from a sequential stream, so
that adding a module does not change the numbers of the others. The manifest has a layer registry (`layers`,
`src/world/registry.ts`): per layer its entry, kind, `origin`, and for generated ones module, version and input hash.
The rule behind `origin`: **a generator never overwrites an `authored` layer or object**; it works around it. So far
only the climate cache is `generated`.
A binary container cannot be read or grepped into an agent's context by accident, has no
base64 overhead and carries checksums.
*Alternative:* JSON with base64 rasters if zero runtime dependencies or readable git diffs
matter more.

### Map model

Equirectangular raster, default 1440×720 (0.25°, 28 km per cell at Earth size, exactly 8
rows per 2° model band). The size is stored in the file; the default height is a multiple of
90. Layers: `elevation` Int16 metres, `regions` Uint16 ids. **Land is elevation above
`seaLevelM`; there is no separate land mask**, so heights and coastline can never
contradict each other and "more or less ocean" is one slider. Tests use 360×180.
2880×1440 (0.125°, 14 km) is a choice per world (owner decision 2026-12-21, M24): "Neu" offers it, and
"Raster verfeinern" (`refineWorld`, `src/map/resample.ts`) takes an existing world there: elevation
bilinear, but every new cell on its parent's side of the sea level, so coasts, land shares and with them
the climate stay exactly as they were; regions pass their index on. 1440×720 stays the default. *Alternative:* a cube-sphere only if polar editing
proves unusable.

### Editing and display

CPU typed arrays are the truth. Picking is an analytic ray–sphere intersection. A brush dab
is a spherical cap; per row the longitude half-width is
`acos((cos ρ − sin φ sin φ₀) / (cos φ cos φ₀))`, so brushes stay round at the poles and
across the 180° seam; strokes place dabs every ρ/3 along the great circle. Tools: land,
ocean, raise, lower, smooth, sea-level slider, live ocean share. Undo is copy-on-write of
48×48 tiles per stroke (capped by bytes at 64 MB on every grid, not by steps) and also covers sea level and the region table. A pure
CPU compositor (hypsometric tint, metric hillshade, region tint, borders, climate overlay)
writes RGBA for dirty rows into one `DataTexture`; a change of the whole map (sea level, undo) is redrawn a
slice per frame (`src/three/sweep.ts`). The draft is written uncompressed and without the climate cache,
because packing a fine world takes half a second. Rendering is on demand.
*Alternative:* GPU brushes, displacement or heightmap import once a measured need exists.

### Creation flow

As built (M17). The app opens on a start screen (`src/ui/start.ts`) when no draft and no file
is there: example Earth, random world, open a file. A stepper above the tabs
(`src/ui/stepper.ts`) leads through the existing views: 1 constellation (orrery and the sun
group of the sidebar), 2 map, 3 countries (the region table of the map tab), 4 climate. It is
a guide, not a wizard: every tab stays reachable, the current step follows from the open tab,
and no step starts a model run by itself (step 4 offers a button when the climate does not
belong to the map). Both generated worlds start from the Earth preset with land mode `map`,
and are documents without a file (`DocumentManager.startFrom`): drafted, but not marked unsaved
until the first edit, because they can be made again.

The random world is value noise on the sphere, cut at the level that gives the wanted ocean
share (`src/map/noise.ts`); the file stores its `seed` and a `generator` record, enough to make it again. The example Earth is embedded
in the app as `config/example-earth.world`, a copy of the Earth fixture (app code must not
import from `tests/`; a test keeps the two equal). It makes `dist/index.html` 2.7 MB instead
of 0.9 MB. *Alternative:* a coarser example, at the price of a map that looks worse than the
worlds users paint.

### Map → climate coupling

- **Stage A (changes the energy balance):** land fraction per 2° band from the map feeds
  the existing model input. The built-in Earth table stays the calibration reference.
- **Stage B (diagnostic only, `src/climate2d`, M11):** land cell temperature = band land column
  + (w − band mean of w) × (inland column − coast column) − 6.5 K/km × height, where w is a
  continentality weight from an upwind sweep along the model's wind belts. Ocean cells use
  the ocean column and sea ice. The mean-preserving form is required because the model's
  coast and inland columns are diagnostic and do not depend on land fraction. The columns and
  the band mean of w are interpolated between band centres; one constant per band and month
  restores the exact band mean. w relaxes towards 1 over land (3000 km) and towards 0 over sea
  (1000 km); the lengths are plausible round values chosen with the station table in view, not
  a fit. The fields are built on the
  main thread when a model result arrives (about 25 ms at 1440×720, 55 ms at 2880×1440), never on a map edit, and
  shown as layers of the Karte tab (temperature per model month, thermal zone, sea ice).
  Their error against 17 Earth stations is published in `CALIBRATION.md` and in the assumptions
  view: RMSE 7.8 K in January and 4.8 K in July over all 17 (9.5 and 6.5 K before the M23
  recalibration); over the 14 stations below 600 m 7.33 and 2.65 K, where M23 aimed at 6 K.
- **Moisture (diagnostic only, experimental, `src/climate2d/march.ts` and `moisture.ts`, M18, M26):** index per land
  cell = humidity belt × march. The march carries moisture along the model's trades,
  westerlies and polar easterlies, which blow at an angle to the latitude (0.5 km across per km along it). It is
  computed for two seasons, with the convergence line at the southernmost and northernmost ITCZ of the land column;
  the Hadley edges shift with it, and trades that cross the equator turn into a westerly monsoon. The
  westerlies start with the moisture of the trades at the high. Recharge over sea (1000 km), rain-out over land (5000 km, rain ∝
  moisture × saturation), a capacity exp(−height / 2 km) that forces rain out where the ground
  rises and leaves the lee unsaturated. The belt is the rain belt around the model's ITCZ (sea and land column) and,
  outside it, a factor 0.3 that rises to 1 across ±5° around the dry belt's poleward edge; half of the rain-belt rain
  does not depend on the march. A zone layer turns dry cells of the three warm thermal zones
  into steppe (index below 0.25) or desert (below half), with a limit that falls to zero
  between annual means of 5 °C and −7 °C. All numbers are assumptions, none is fitted. The
  layers stay separate from the thermal zone layer and are marked experimental; they are not
  in the climate cache of the world file (its belts hold no ITCZ or dry belt).
- Edits mark results stale; the button runs derive → model → fields (a few seconds at most)
  and shows the distance to the snowball threshold afterwards.

*Alternative:* snow albedo by elevation bins once the Earth map is shown to keep the
calibration; a 2D energy-balance model only together with a full recalibration.

### Regions (countries)

Raster ids on the map grid plus a table `{id, name, color, kind?}`; the id is a stable slug
that is never reused, so note links survive renames. Same brush, fill and undo engine as
terrain, with a "land only" option. Borders are drawn where a neighbour id differs. Labels
are HTML elements at the centroid, snapped to the nearest member cell. `flyToRegion` slerps
in ~600 ms, with the camera latitude clamped to 85°. Rasters need no polygon topology and no
special cases at the antimeridian or the poles, and regions cannot overlap.
*Alternative:* vector borders if 14 km cells disappoint as well; a second layer
for provinces or disputed areas as a later format version.

### Obsidian plugin: viewer and linker only

No model, no worker, and it never writes the world file. An `ItemView` in the right side
leaf; the world path is a setting with auto-detect; the file is read with
`vault.readBinary` and reloaded on vault `modify`, with an mtime poll as fallback.
Note → globe: on `file-open`, the frontmatter property `demiurg-region` wins, else the note
basename equals a region name; also `obsidian://demiurg?region=`. Globe → note: a click
opens the linked note; if there is none, the plugin **asks before creating one**.
`isDesktopOnly: true`.
*Alternative:* `registerExtensions` with a `FileView` when several worlds per vault are
wanted; editing inside Obsidian and mobile support after 0.1.

### Bilingual UI, English docs

Gettext style: `t('deutscher Text', params)` with an `en.ts` dictionary and
`npm run i18n:check` (fails on missing entries and on unwrapped UI strings). The scaffold
came first, so all new UI was bilingual from day one; the legacy strings moved in two
passes (M19, M20). The model writes no sentences: it returns codes with numbers, and
`src/ui/model-text.ts` words them (constellation flags: `src/ui/constellation.ts`).
Number formatting follows the locale. Docs and new code comments are in English; German
identifiers in data (`meer`, `kueste`) stay. The language is fixed at page load: `?lang=`,
then the choice of the header switch (browser storage), then the browser language. The switch
reloads the page and leaves unsaved work to the draft (M28), so no view re-renders for it; the
desktop shell lets the page reload itself and no other navigation.
*Alternative:* a typed key catalog when a third language or outside translators arrive.

### Constellation inputs

The parameters gain `sun.massMsun` (0.6–1.4) and `planet.semiMajorAU`. Flux =
S₀ · L / a², the year follows from Kepler, and luminosity and radius default from
main-sequence relations and can be overridden. **`WYR` stays an Earth-year unit**: the heat
capacities are stored in W yr/(m² K), so a derived year must not rescale them.

**Time axis** (M25, `src/model/timeaxis.ts`): the model always steps in about one Earth day,
the step it was calibrated with. `model.stepsPerYear` counts the steps of one Earth year; a
planet year of y Earth years takes `round(stepsPerYear · y)` steps, never fewer than 48 (4
per month). Every table with one slot per step, and `ClimateResult.days`, has that length:
365 only for a year like Earth's, 51 to 1863 across the sliders. The 12 months stay equal
parts of the year. The guest-star cycle is stepped the same way however long it is (up to about
190 000 steps at the slider corners; M28 dropped a budget of 40 000, beyond which longer steps
made the cycle too cold). *Alternative:* sub-steps inside 365 fixed slots keep the array
lengths, but "day" is then no day and a short year steps finer than the calibration.

As built (M16, `src/model/constellation.ts`, `validity.ts`): the year is √(a³/M) Earth
years; **"a year" in every model output is the planet's own year** (guest period, moon
cycles, sink rates, spin-up counts), and the Earth year survives only as the unit `WYR`.
The main-sequence relations are L = M⁴ (the relation the guest stars already used, so one
tool has one relation) and R = M^0.8. The luminosity stays the input `sun.luminosity`: the
mass slider and the CLI's `--star` set it to M⁴, the luminosity slider and `--set`
override it. The radius has no parameter and is always the main-sequence one. Distance slider 0.3–2.5 AU,
luminosity slider 0.1–4 L☉. Where the constellation leaves the model's range, the model
returns coded validity flags (mass range, luminosity far from M⁴, tidal locking, long time
steps, moons outside the Hill sphere, guest-star limits away from the reference), worded
in `src/ui/constellation.ts`; a global mean beyond the runaway-greenhouse limit is a
warning of the run. A world file written before M16 reads as 1 M☉ at 1 AU.

### Testing and vault safety

Plugin tests run in Vitest against an in-repo stub of the `obsidian` module. One
real-Obsidian spec (`scripts/obsidian-smoke.mjs`, M15) runs the built plugin in an unpacked
Obsidian on a temp profile and a temp copy of `test-vault/`. It uses `obsidian-launcher` for
the download and the profile and the Playwright already here for driving it (owner decision
2026-12-23; *alternative:* wdio-obsidian-service, 376 more packages and a second test tool).
A second Obsidian on one Windows account is not isolated by its profile alone: it registers
itself for `obsidian://` and shares one named pipe per user with the first, through which
links reach the first one's vault. `scripts/lib/obsidian-shim.cjs` closes both before
Obsidian's own code runs, and the cached program has its app archive renamed, so that on
a temp profile it runs nothing without the shim (started by hand it would use the owner's profile, see AGENTS.md). Electron tests use Playwright with a temp user-data dir and
stubbed dialogs. Agents never call the Obsidian CLI: it falls back to the most recently
focused vault, which is the owner's real one. The plugin copy script is hard-wired to
`<repo>/test-vault` and has a self-test.

### Build and release

esbuild (a direct devDependency since M13) bundles the plugin into `dist-plugin/main.js` and the Electron main and preload scripts (CJS, externals
`obsidian` and `electron`); Vite keeps building the renderer. One repo, one version.
First release: Windows x64 NSIS installer and portable zip (unsigned), the single HTML
file, the plugin files, an example world and SHA-256 sums. `scripts/release.mjs`
(`npm run -s release:dry`) builds them with electron-builder and checks them (M22);
`package.json` holds the version, `scripts/version-sync.mjs` copies it into the manifests
and `versions.json`, and a release tag is the bare version (Obsidian's rule).

## What the model does not capture

These limits must stay visible in the UI next to the layers they affect.

- The climate model is zonal: the longitude of land does not change band temperatures.
- No ocean currents or gateways, no stationary waves, no monsoon dynamics, no winds
  deflected by terrain, no lakes.
- Elevation does not feed back on the energy balance in 0.1: plateaus and ice sheets do not
  raise albedo, and inland basins below sea level count as ocean.
- Greenhouse effect and planetary albedo are Earth-calibrated and do not react to the ocean
  share; a nearly dry or nearly drowned world keeps Earth's water vapour and clouds.
- The lapse rate is a fixed 6.5 K/km (set by moist processes; it does not scale with
  gravity).
- Random worlds are noise, not geology: no plates, mountain ranges, shelves, rivers or erosion;
  heights only follow the distance from the cut level.
- Star and orbit: the star's spectrum and age do not change albedo or the OLR fit, which
  stay Earth's; there is no runaway or moist greenhouse (a warning marks results beyond
  282 W/m² of outgoing radiation); tidal locking is flagged, never computed.
- The result depends on the time step, which is therefore kept at the calibrated Earth day:
  with a quarter of it the global mean is 0.4 K higher (1 to 5 Earth years; 0.7 K at 0.3),
  single bands at the ice edge differ by 1 to 3 K (up to 9 K at 0.3 Earth years).
- 1D models tip into a snowball earlier than full climate models; near the threshold a
  small map edit can flip the result.
- The 2D temperature layer inherits all of the above and adds its own: the fixed lapse rate
  makes plateaus 9–14 K too cold (Lhasa, Denver); where a band has little land the model's
  land column is as cold in winter as a large continent's (Buenos Aires in July, 13 K); a
  mountain range does not shelter its lee; a basin is as warm as its height says (no
  cold-air pools, no inversions: Yakutsk in January is 10 K too warm); sea ice freezes a
  whole latitude band at once. A model month is a twelfth of the year counted from the
  northern spring equinox, not a calendar month.
- The moisture index and the dry zones (`src/climate2d/moisture.ts`, M18, M26, experimental) follow
  winds that depend on latitude and season only: no cyclones, heat lows or stationary waves, and a monsoon that
  ends at the ITCZ of the land column. On Earth the dry share fits (32 % of the land, Earth 30 %), but the land
  behind the humid east coasts at 25–40° is too dry (eastern United States, south-east China); air gets
  no moisture back over land behind a range; no ocean currents (a coast is not
  drier beside cold water); no evaporation demand in the index (only the zone rule knows
  temperature); no seasons of rain (no savanna, no Mediterranean class); no lakes, rivers or
  land cover. The index is a relative supply of rain, not millimetres. Outside 30–95 % sea
  the layers carry a warning. Results per region: `CALIBRATION.md`.
- Stage A reads one number per 2° band from the map. The land share was only ever tried
  between 40 % and 90 % ocean (the ocean slider); with Earth's parameters the model cools
  with more ocean (17 °C at 40 %, 7 °C at 100 %; bright sea ice replaces darker snow-covered
  land), a slope that is not validated and that real water worlds need not follow. A map outside 40–90 % ocean carries a model warning.
- The built-in Earth table is the calibration reference. Since M23 it is generated from the
  same ETOPO 2022 fixture (10° bands, `npm run -s fixture:land`); Earth through the map (2°
  bands) is 0.2 K warmer than the table run.

## Facts still to be proven

| Claim | Where it gets proven |
|---|---|
| Vault `modify` fires for an externally rewritten file with an unregistered extension | proven in M15 (Obsidian 1.16.2, Windows): the spec holds the mtime poll and the globe still reads a file renamed over the old one (about 30 ms, new picture seen within about 100 ms); without that event the poll shows it after 1.4 to 2.0 s |
| Bundle sizes, stamp and pipeline timings | measured in M3, M4, M13 |
| Continentality lengths | not measured: M11 set round values (3000 / 1000 km) with the station table in view; a fit is pointless while the zonal columns miss the stations by 6–10 K |
| Installer size and electron-builder behaviour | M9, M22 |
