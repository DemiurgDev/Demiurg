# Open items

Everything that still needs a fix, a check or a decision, collected in one place so that
nobody has to search the milestone briefs or old chats. Started 2026-12-20 after M7.

**Rules for this file:** one line per item with where it came from. When an item is fixed,
delete its line (git keeps the history). When a milestone session finds something it will
not fix itself, it adds a line here as well as under "Notes" in its brief. Items that
already have a milestone are listed under that milestone; the session doing that milestone
reads its block here first.

## 1. Waiting for the owner

Approvals and product questions that block milestones are in
[ROADMAP.md](ROADMAP.md) under "Waiting for the owner" (GitHub account, Obsidian behaviour, border resolution, experimental precipitation, unsigned installer). In addition:

- **Before the first push:** `npm run -s docs` can only refuse vault note names that once appeared in the
  repository. Add others (one regular expression per line) to the untracked `docs-deny.local.txt`. (M21)
- **Format, any time before the first release:** reserve a world `seed` and a generic layer registry (origin,
  input hash) in the world file now, or accept a format migration later? See
  [PHASE2.md](PHASE2.md), last section. Not decided; M8 added neither.
- **Any time:** a language switch in the UI? Today the language is fixed at page load
  (`?lang=`, then the browser language). It was not in the brief of M17 and is not built. (M2)
- **Any time, look at the Karte tab on a refined world with a few countries painted:** are borders in 14 km steps
  good enough, or is smoothed (anti-aliased) border drawing still wanted? Also not built: coarsening a world, a
  grid of its own per layer. And: refining flattens small painted islands (one 30 km dab of 100 m land keeps a
  quarter of its mean height; the question says so). Keep, or carry heights over unsmoothed near coasts? No vector borders (owner decision 2026-12-21). (M24)
- **Any time:** rename the project folder to `Demiurg`. (M2)
- **Phase 2:** which "HistSim" was meant, djeyprott/sim or rossbalch/histsim? (PHASE2.md)
- **When phase 2 starts:** the fixed rules of each world event, and whether an
  event lies before the simulated period (then it is only the starting state). Phase 2's
  tolerance curves would rest on the M11 fields, which adds weight to the calibration item below.
  (PHASE2.md, civilisation section)
- **Calibration after M23, three questions:** (1) Land summers in the subtropics stay 3 to 6 K too cold and the
  January station errors stay large (Reykjavik −16 K, Moscow −12 K, Yakutsk +11 K, Winnipeg +8 K). The first needs
  a land albedo of its own or a dry subtropical belt in the energy balance, the second a sea and a land column
  that differ by longitude; both are model changes with a recalibration. Accept the layer as a pattern, or plan
  one of them? (2) Five of the commission's nine targets now sit within about 10 % of their limit (equator 27.9 of
  28 °C, 60° N 0.2 of 0, inland 62° N −30.5 of −30 and 19.8 of 20, global 15.8 of 16): the land targets pull the model warm.
  Widen nothing, or re-state the commission's ranges at sea level? (3) `tests/kalibrierung.test.ts` (the first
  calibration's search) is superseded by `npm run -s calibrate`: delete it? See EICHUNG.md, "Recalibration
  against the real Earth". (M23)

## 2. Already assigned to a milestone

### M8 leftovers (open, save, draft)
- A restored draft shows no note for the decode `warnings` / `filled` (the file open does). Minor.
- `overrides()` / `overridesCard()` in `src/ui/docbar.ts` (model values a world overrides) have no automated
  test; they read the store. Checked by hand through a Playwright probe only.
- The browser adapter downloads for both save and saveAs; the user picks the folder in the browser (in-place save
  exists in the desktop shell since M9). "Unsaved" stays on after an undo back to the saved state.
- The header wraps to two lines at 1400 px with the document bar; look at it by hand and tidy if it annoys.

### Model: what M23 left
- The inland column is not always the most continental one. Where a band is more than about half land at low
  latitudes its exchange (ν_B with the latitude shape) exceeds the land column's, and its winter is milder than
  the land mean (uniform 60 % land, coldest day at 21°: land 14.9 °C, inland 16.5 °C; not on Earth at the
  defaults). The 2D layer keeps its sign because it uses inland minus coast. No test covers it. (M23 review)
- Where a band has almost no land the inland column is far below anything real and got deeper with M23: at
  55° S on Earth its July mean is −70 °C (before M23 −63 °C) next to land and coast at −7 °C. It gives the 2D
  layer a slope of about −63 K per unit of continentality there (Tierra del Fuego, where w spans 0.01 to 0.11,
  so a few K). Cap the inland exchange from below by the land column's, or leave it? (M23 review)
- The CRU-derived targets cannot be re-derived in the check: the climatology is not in the repo
  (`npm run -s targets:cru -- --all` needs `.cache/cru/`). A changed fixture or continentality default leaves
  them stale without a red test. (M23)
- The stations are 1991–2020 normals and the CRU targets 1961–1990 (about 0.5 to 1 K apart); nothing corrects
  for it. (M23)

### M13 / M14 (plugin, note links): regions
- Region ids are slugs of a-z and digits: names in other scripts (Россия, 日本) all give `region`, `region-2`, ...,
  and some Latin letters vanish (Ørsted → `rsted`). Fine for links by id, useless as readable ids; a
  transliteration table or a user-editable id is open. (M12)
- Two regions may carry the same name (ids `nordbund-2`, `nordbund-3`); the Regionen table of the app shows no hint.
  The plugin warns once per session when a note or a link names such a country and uses the first. (M12, M14)
- `flyToRegion` cannot centre a region whose centre lies beyond ±85°: the camera latitude is clamped
  (architecture), so a polar region is shown from 85°, up to 5° off. (M12)
- The plugin reads region statistics through `regionStats` of `src/map/regions.ts` (pure; ~10 ms for 90 regions
  at 1440×720, ~30 ms at 2880×1440); the app memoises them in the edit session. (M12)

### M14 / M15 (plugin)
- `npm run -s obsidian:smoke` is not a step of `npm run check`; nothing reminds of it after a plugin change except
  AGENTS.md. It covers Windows and Obsidian 1.16.2 only: the manifest's minAppVersion 1.8.7 has never been run, and
  a new Obsidian version means a new download and a new look at its main process for the shim. (M15)
- The Obsidian test replaces one link of the chain: Windows' own lookup of `obsidian://` in the registry. The click
  and the second launch with the URL are real. (M15)
- When `readBinary` itself fails, the leaf shows the file system's message (English, e.g. "EBUSY: resource busy")
  inside the German text. (M13 review)
- The globe in the plugin shows no region labels and no hover (a click works since M14, through `viewer.pick`):
  labels live in `src/three/region-labels.ts`, which the plugin may not import; move them into `src/globe`? (M13, M14)
- A note created by `Notiz anlegen` is indexed by Obsidian's metadata cache only later: until then it claims its
  country only through its file name (the same as the country's name unless the name needed cleaning, then a
  second notice offers another note). The stub cache answers at once. (M14 review)
- `newNotePath` keeps control characters (a NUL in a region name stays in the file name), does not cap the length
  (a 300-character name gives a 300-character file name) and does not avoid Windows device names (`CON.md`). Such a
  create fails and shows its error in a notice; nothing is written outside the folder (`../../x` becomes ` .. x.md`).
  Region names come from the app's single-line field, so only a hand-edited world file reaches this. (M14 review)
- Name matching folds case (locale-independent) and NFC, nothing more: `Ærø` and `Aero` are different names. (M14)
- The `obsidian` devDependency (types only, nothing of it is bundled) brought `moment` and `@codemirror/*` along,
  about 7 MB in `node_modules`. (M13)
- The mtime poll stats the world file every 2 s while a globe leaf is open. (M13)

### Moisture layers (M18): decide before 0.1.0 is published
- **Owner decision:** the moisture layers meet the six Earth checks of the M18 brief but are wrong on a
  continental scale (eastern United States and south-east China are desert; steppe and desert cover 44 % of the
  land, Earth 30 %). They ship as two separate layers marked "(exp.)" next to the untouched thermal zone layer.
  Keep them in 0.1.0 like that, hide them behind a setting, or spend a milestone on winds that are not purely
  zonal (below)? This is the roadmap's question "may the precipitation layer ship as experimental". (M18)
- The misses share one cause, the purely zonal wind. Two candidates, neither tried in code: trade winds and
  westerlies with a meridional component (north-east trades, south-westerlies; a 2D upwind march instead of
  rows), and a seasonal monsoon wind from the model's land-column ITCZ (`monsoonMonthly`). Wider mixing across
  latitude does not help: with ±10° instead of ±3° the eastern United States stay dry (index 0.14) and the
  Great Basin is no longer dry (28 % steppe; `npm run -s sim -- moisture --world tests/fixtures/earth.world --opt mixDeg=10`). (M18)
- A windward coast inside the dry belt reaches at most the belt factor 0.3 and sits at the steppe limit of 0.25
  (Queensland coast: index 0.23, steppe). Forced rain is damped by the belt like any other rain. (M18)
- The moisture layers are annual means. `moistureField(m, period)` gives the index per model month (tested, the
  rain belt follows the ITCZ), but no layer shows it and the zone rule has no seasonal class. (M18)
- The climate cache of the world file does not hold what the moisture needs beyond the wind belts (ITCZ per
  month, dry belt, rain-belt half-width), so the plugin cannot rebuild the moisture layers from the cache.
  Adding them changes the cache entry: a format decision. (M18)
- The march runs on the main thread with the other fields (Earth: about 25 ms at 1440×720, about 70 ms at
  2880×1440; reused while map and wind belts stay the same). A map with very little sea is about ten times
  slower, because every row then needs the bisection: about 700 ms at 2880×1440 and 200 ms at 1440×720 with one
  sea cell per row, 380 ms and 95 ms with 99 % random land (measured by the verifier 2026-12-27, before the
  rain-out step became exact; not measured again). Move the fields to the worker if it shows. (M18)
- `sim -- moisture --write` and `sim -- stations --write` write the published tables for whatever `--world` is
  given; only the tests, which compare with the Earth fixture, catch a wrong one. (M18)
- Sea ice does not stop the recharge of the air in the moisture march (stated in the panel "Nicht erfasst"). (M18)
- The assumptions view lists the moisture assumptions in a card of their own (`src/ui/views/feuchte.ts`), not
  as rows of the legacy `ASSUMPTIONS` table; M20 did not merge them. The card shows no
  per-region reason: the notes of `config/moisture-regions.json` are English only. (M18)

### M13 / M18 (plugin, moisture): 2D fields
- The plugin can rebuild the fields from `cache/climate.json` with `decodeClimateCache` + `prepareDownscale`
  (pure, tested); nothing in the app reads the cache yet, it only writes it. The cache is written on save only
  when the shown result is a full run of exactly the saved world; after picking a guest-cycle year there is none
  until the next full run. (M11)
- `CACHE_MODEL_VERSION` in `src/climate2d/cache.ts` must be raised by hand when the model or the field method
  changes its output; nothing enforces it (a changed golden is the signal). (M11)

### M9 / M13 (desktop app, plugin)
- esbuild is a direct devDependency since M13 (owner decision 2026-12-21), but npm still has not approved its install
  script (`npm install-scripts approve esbuild`?); today the binary that tsx brought along is used. (M9, M13)
- Nobody has used the desktop app by hand yet: visible window, real Windows dialogs, a vault folder with Obsidian
  open (rename retries on EPERM are untested against a real lock). (M9)

### Creation flow (M16, M17)
- Owner decision: the mass slider overwrites the luminosity with M⁴ each time it moves (the architecture's
  "defaults from main-sequence relations and can be overridden"). If that annoys, make it a button. (M16)
- Owner decision: the star's radius has no parameter (always M^0.8); the architecture allows an override. (M16)
- A random world's seed and ocean target are only in its name and in the note after creation, not in the file; see the
  `seed` question in section 1. (M17)
- The document bar calls the example Earth and random worlds "Neue Welt" until they are saved. (M17)
- `npm run -s check -- --fast` takes about 11 s instead of 2: `tests/constellation.test.ts` alone needs 10 s and is not in
  `SLOW_TESTS` (`scripts/check.mjs`). Split off its slow cases or list it there. (seen in M17)

### M19 / M20 (legacy UI bilingual)
- The search for unwrapped texts (`scripts/lib/unwrapped.mjs`) does not see a single lowercase German word
  without umlaut that reaches the screen through a return value or a variable. (M19)
- The smoke check `tabs` runs in the full run only with `--lang en`, so `check --full` leaves it out; run
  `npm run -s smoke -- --page tabs` after changing UI text. (M20)
- Owner decision: the number fields of the sidebar are native `input type=number`, which the browser formats in
  its own language, not in the UI language: they differ only when `?lang=` overrides the browser. Making them text
  fields would fix it and lose the spin buttons and arrow keys. (M19)
- Owner decision: the "Karte öffnen" button in the Klima tab opens the Stabilität tab, which reads as if it meant
  the Karte tab. The English button says "Open stability map" since M20; the German one is unchanged. (M6, M20)
- Owner decision: the CSV export of the Klima tab is German in both languages. (M20)
- The German UI writes some numbers with a decimal point (the tropics note of the Azgaar export, "Vollmond
  ≈ 0.25 lx", the custom thresholds); left as is, so that M20 changed no German text. (M20)
- The German text of the station card names "Moskau, Kairo, Jakutsk", its table shows the English names of
  `config/stations-result.json`. (M20)

### Before 0.1.0 is published (M22)
- By hand, once: run the installer, double-click a `.world` file, look at SmartScreen's warning, uninstall.
  `release:dry` never runs the installer. (M22)
- `.github/workflows/ci.yml` and `release.yml` have never run on GitHub, and no BRAT install was tried: there is
  no repository yet. (M22)
- Owner decision: the app and the installer show Electron's default icon; there is none of our own. (M22)
- Owner decision: `appId` `app.demiurg.desktop` (electron-builder.yml) identifies the installation for later
  updates; change it now or not at all. (M22)
- `npm audit` reports 8 findings (1 high, `tar`) in electron-builder's build tools; nothing of them is shipped.
  Look again when electron-builder has a new release. (M22)
- Owner decision: the portable zip keeps draft and recent files in `%APPDATA%\Demiurg`, not beside the exe
  (`--user-data-dir` changes it, see INSTALL.md). (M22)

## 3. No milestone yet

### Map → climate coupling (M10)
- The ocean-range warning looks at the global ocean share only (outside 40–90 %). A world with land only within
  ±30° (50 % ocean) gave −7.8 °C with ice down to 30° and no warning (before M23, not measured again); band distributions far from Earth's were
  never tried. Decide what "outside the tried range" should mean per band.
- An unpainted (all-ocean) world with the land distribution "aus der Karte" is an Earth at about 7 °C (since M23;
  a snowball at −51 °C before); "Neu" keeps the
  land mode of the world before. Only the banner warns. Ask, or start new worlds with another land mode?
- With a land mode other than "aus der Karte" the badge reads "Karte nicht im Klima" after an edit and stays until
  an undo or "Neu berechnen"; a preset or a slider run does not clear it. No hint appears for a world that was
  opened with a painted map and such a land mode (only the line in the Karte panel). Same gap after "Neu
  berechnen": a preset click sets the preset's land mode, the climate stops reading the map, and with the map
  unchanged the header shows neither badge nor button (seen by hand, M10 review). "Raster verfeinern" does the
  same: painted land that showed the badge loses badge and button with the refinement, because `store.replace`
  takes the new map as the climate's (seen by hand, M24 review). Rule to consider: show the badge
  and the button whenever the map has land and the land mode is not "aus der Karte".
- With Earth's parameters and a uniform land share the model still cools with more ocean after M23 (16.9 °C at
  50 % ocean, 10.3 °C at 90 %, 6.7 °C at 100 %, no snowball any more). The driver is confirmed: sea-ice albedo
  0.74 against snow albedo 0.60 on land; with the two equal the fall is 1.8 K instead of 10.6 K (EICHUNG.md, M23).
  Earth pins one point (71 %). Still not done: look up coupled aquaplanet runs in the literature (the M10 reviewer
  recalls them warmer than Earth, not colder) and decide whether the sea-ice albedo needs a second anchor. (M10
  review, M23)
- `planet.landMode: "map"` is written to `world.json` without a format version bump: a build before M10 reads it as
  an invalid value and falls back to the Earth table with a warning. No such build was released.
- The store's run bookkeeping (edit during a run, a pending run replaced, a cycle selection next to a run, margin
  after the run) has no automated test; the smoke test covers the plain sequence, the verifier probed the races by
  hand. A failed run after "Neu berechnen" drops the wanted margin; the next click asks again. A guest-cycle
  selection after the margin drops the margin badge (its key holds the cycle phase).
- `npm run -s fixture:earth -- --fetch` was run once (2026-12-20); the missing-raw-grid message and a failed
  download are untested.

### Desktop shell (M9)
- An edit followed by a reload within about 200 ms is lost, on both grids and before M24 as well: the draft write
  started on `pagehide` does not finish (0 of 8 survived; after 2.6 s 3 of 3). (M24 review)
- No prompt when closing with unsaved changes; the draft keeps them (a file on the next start's command line asks
  before it replaces the draft).
- Grants last one run: after a restart the first "Speichern" of a restored draft opens the save dialog with the
  original path preselected (one confirmation), then saves in place.
- There is no "Speichern unter …" button; the save dialog is reached only by saving a world without a file.
- Disk errors show the system's English text in the German UI ("ENOENT: no such file or directory …").
- Temp-plus-rename replaces a hard-linked file (other links keep the old bytes) and drops its ACL; a temp dot file
  left by a crash between write and rename is never cleaned up. Symlinks are followed.
- `saveAs` appends `.world` to a name without extension after the dialog has closed, so an existing `name.world`
  would be replaced without the dialog's overwrite question. Not reachable on Windows (the dialog adds the extension
  itself); check on Linux/macOS before packaging for them. (M9 review)
- No recent-files list, no application menu (Ctrl+S does nothing), no CSP header (the page is file:// and every
  request outside dist/ is cancelled in the main process instead).

### 2D fields (M11)
- The fields are built on the main thread with every model result (about 20 ms at 1440×720, w is reused while map
  and wind belts stay the same), also when the Karte tab is closed. Move to the worker if slider drags stutter.
- The store's field bookkeeping (fields null after an edit during a run, stale after an edit, cache only for the
  run's own world) has no unit test; the smoke test covers build, layers, switch-back on an edit and the cache.
- Model months start at the spring equinox, so "month 1" is not January; the Klima tab has the same convention.
  A calendar for the layers (and for other planets, a named month) is not built: M17's brief did not have it.
- The thermal zone layer has no moisture: the Sahara shows as "temperate". Steppe and desert are in the separate
  experimental layer of M18 ("Trockenzonen (exp.)"); whether the two merge is the owner decision under
  "M22 (moisture, M18)".
- Temperature and sea-ice layers show no relief shading; mountains read only through their colder colour.
- A cycle-year pick while the fields are stale drops them (there is no full run to date them); the layer then
  offers "Klima rechnen". Fields of the world before stay on screen for a newly opened world of the same grid
  until its run ends (reasoned from the code by the verifier, not seen).
- Steps at the 2° band edges: up to 7.3 K between two rows where the model's land column jumps (ice and snow
  lines; measured by the verifier at 54° S), stated under Annahmen and in the layer note. A smoother mean-preserving form (offsets interpolated too) would remove them.
- `check --full` opens the Karte tab with the first preset only; a layout change that pushes the globe below the
  fold under presets that show two banners shows only in `npm run -s smoke -- --tab karte` (all presets, 60 s).
  That happened once in M11. Add a second preset to the full check, or fix the fold (see "Map editor and globe").
- Winnipeg's station values were read from Wikipedia citing Environment Canada (the original page did not load),
  Nairobi's are the 1961–1990 normal. Replace both with 1991–2020 originals when reachable.

### Map editor and globe
- At small window heights the tool palette pushes the globe below the fold; the user has to
  scroll before painting. Layout fix needed (palette beside the globe, or a fixed globe
  height that fits). (M7, seen by hand at 1024×768)
- Smoothing with a 2000 km brush near a pole takes about 10 ms per dab at 1440×720 and about 40 ms at
  2880×1440 (at 40° N 2 and 9 ms), so it stutters on a fine world. Limit the smoothing radius or spread it over
  frames. Timing is pinned only for Land at 800 km. (M7, re-measured in M24 on a busy machine)
- Raised land up to a few hundred metres is barely visible: the height ramp runs to
  6000 m. Consider a non-linear ramp or stronger hillshade for low relief. (seen by hand)
- A composite undo step whose edits cancel out (raise, then lower) still counts as a step.
  (M4)
- Painted cap area deviates 2.5–4.5 % for brushes of 1°–3° radius, because a cell is either
  land or sea. Known limit, not a defect; matters only if small brushes get an area
  readout. (M4)
- Right-drag pan on the globe is off (pick and flyTo assume the camera orbits the centre).
  Bring it back only together with a fix for those. (M5)
- `setMapTexture` refuses images beyond the GPU texture limit; the Karte tab and the plugin resample
  (`displayHeight`), any new caller must do the same. (M5, M6, M13)

### Constellation (M16)
- Short years: at 0.3 Earth years the one-day step is 0.67 K colder in the global mean than a quarter of it (Earth:
  0.41 K), its ice edge lies 2 to 4° nearer the equator, and single land bands there are up to 9 K colder in winter.
  The former 365 steps per year were nearer the fine-step result there. Known limit: the criterion
  the owner accepted on 2026-12-27 covers one Earth year and more; only a recalibration would remove it. (M25)
- **Owner decision, step budget of the guest cycle (M25).** Beyond 40 000 steps (at 1 AU guests from about 31 AU
  on) the cycle takes longer steps and gets too cold: at 1 AU 0.2 to 1.3 K globally, at other distances or with
  light guests up to 5 K, and `ring` at 2 AU freezes over falsely. Flagged red above 2 d only; at 1.8 d it is
  already 0.5 K (1 AU) to 2.4 K (0.6 AU). Dropping the budget costs 0.8 to 1.4 s more per run with guests at 60 AU
  and removes error and flag; recommended. (M25)
- L = M⁴ is too bright for K dwarfs (61 Cyg A: 0.24 instead of 0.15 solar luminosities). A better relation would
  also change the guest stars and so the goldens: owner decision. (M16)
- The shown guest-star light (`fluxMax`, lux, full moons in sidebar and Gaststerne tab) is measured from the main
  star, not from the planet: 26 % too low at 1 AU (as before), 64 % at 2.5 AU. The model's forcing is right.
  Fixing the read-out changes golden output. (M16)
- The guest cycle is rounded to whole planet years: 9.49 becomes 9 at 2.5 AU with guests at 15 AU. No flag. (M16)
- At the shortest year (0.14 Earth years) the spin-up stops with about 0.3 K of drift left (Earth: 0.06 K). (M16)
- The 33–36 AU resonance band and the Kozai limit of the guest stars are not rescaled with star mass or planet
  distance; flag `guestReference` says so. Needs the analysis redone for other constellations. (M16)
- Old world files change their input hash (two new parameters): a stored `cache/climate.json` counts as stale.
  Nothing reads the cache yet. (M16)

### Stability map (Stabilität tab)
- A full map takes 40–50 s (about 170 runs). (M0)
- The progress bar is an estimate and can jump at the end. (M0)
- The staleness key ignores the guest stars and the preset name: after changing a guest
  star the old map may still look current. Check and fix. (M0)
- Monotonicity shortcut: a warm island strictly between two frozen probes would go
  unnoticed. Tests show full columns are monotone today. (M0)
- Views other than Stabilität re-render completely on every store emit. (M0)

### Code hygiene
- `src/map/brush.ts` is 311 lines (guideline 300); move the validation out if it grows.
  (M4)
- `UndoStack` accepts only Int16/Uint16 layers by type, not at run time. (M4)
- `terrainPalette` in `src/ui/colors.ts` repeats the hex stops of `blueSeq`/`orangeSeq`
  instead of slicing them. (M6)
- `scripts/lib/run.ts`: `PRESETS[name]` in the `sim` CLI probably accepts
  `Object.prototype` names such as `constructor`. Fixed for `world` only. (M3)
- World format v1 has no `checkpoints` key although the architecture once listed it; add
  it when checkpoints move into the world file. (M3)

## 4. Never checked by hand

Passed their automated checks, but no person or reviewing session has looked at them:

- The two new sliders ("Schmales Land: Exponent q", "Breitenform ν Binnenland") and the reworded station card and
  assumptions entries of M23 in a real browser; the smoke test reads them as text only. (M23)

- The Stabilität map in a real browser (colours, legend, grey snowball cells). (M0)
- The Karte tab with a real loaded world file through the Öffnen button by hand (the smoke test opens one with
  a file chooser and probes pixels). (M6, M8)
- Öffnen and Speichern by hand in a normal browser window (smoke only, headless). Neu, the confirm question and
  the draft restore after a reload were tried by hand on 2026-12-20. (M8)
- Smooth, Lower and Ocean tools and the sea-level slider by hand (Land, Raise, undo and
  redo were tried by hand on 2026-12-20). (M7)
- The details of the M1 fix round (goldens pinning, DOM-reference bypass): `check --full`
  was green and the goldens identical, the fix report itself was not read. (M1)
