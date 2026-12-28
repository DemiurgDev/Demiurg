# Phase 2: from geography to history (idea collection)

Status: **ideas only, nothing decided, nothing scheduled.** Written 2026-12-20 from a first
survey. Phase 2 starts after release 0.1.0 (M22). Do not build any of this inside M5–M22;
the one exception worth a decision earlier is the file-format reservation in the last
section.

## The owner's plan

Planetary basics and geography (phase 1, M1–M22) → climatology → hydrology → ecology and
resources → civilisation → historical simulation.

Three requirements stated by the owner:

1. **One shared data structure** that every module reads and writes, so that the
   connections between modules are kept.
2. **Seed-based generation**, so that every result is reproducible.
3. **Historical snapshots**: the state of the world at earlier points in time.

And one hard wish: run the history algorithms **between a given start and the present
state of the world as a fixed end point**, so that the tool computes what could have
happened in between.

## Survey of existing programs

Facts below come from the projects' READMEs and licence files on 2026-12-20. "Not
verified" marks what could not be confirmed; check before relying on it.

| Program | Licence, language | Bridge | Take code | Verdict |
|---|---|---|---|---|
| Azgaar's Fantasy Map Generator | MIT, JS moving to TS, Vite, D3 | fair, one way only | good | port algorithms |
| WorldEngine (Mindwerks) | MIT, Python 3.9–3.14 | poor | little use | Holdridge classification only |
| GRASS GIS | GPL ≥ 2, C | possible but heavy | no (licence) | write our own |
| Civs (ftomassetti) | Apache 2.0, Clojure | none | ideas only | inspiration |
| histsim (djeyprott/sim) | Apache 2.0, C++20 | hard | architecture yes | best model to follow |
| histsim (rossbalch) | GPL 3.0 per sidebar, Rust | medium, via files | no (licence) | usable as an external program |

Licence consequences, assuming Demiurg is released under MIT (suggested, not decided):
MIT and Apache 2.0 code may be ported with attribution (Apache also needs its notice).
GPL code (GRASS, rossbalch/histsim) must not be copied or ported into Demiurg; it can only
be run as a separate program that exchanges files.

### Azgaar's Fantasy Map Generator
- Same stack as Demiurg, actively maintained (version 1.163.0, 2,837 commits). Seeded PRNG
  (`alea`).
- The map is a flat rectangle of Voronoi cells, not a sphere. A full bridge is therefore
  lossy. What works: export a cut-out of a Demiurg world as a height image and load it in
  Azgaar's image converter, for regional maps. One way only.
- Worth porting: river generation, biome matrix, scoring of town sites, spread of cultures
  and states (cost-based flood from seeds), name generation.
- Not verified: the data model (the wiki page could not be fetched) and whether the
  generators can be called without global state and the DOM. From general knowledge the
  legacy code leans on globals (`pack`, `grid`), so re-implementing the algorithm is
  likely cheaper than lifting the code. The README describes a planned split into data,
  generators, editors and renderers; check again when phase 2 starts.

### WorldEngine
- Its climate comes from noise, latitude and rain shadow (per README). That is weaker than
  Demiurg's Earth-calibrated energy-balance model; it would not extend it.
- Flat rectangle (`-x`/`-y`), no wrap-around stated. Shipping Python inside an Electron app
  is expensive.
- Useful: the Holdridge life-zone classification from temperature and precipitation or
  humidity (a few dozen lines to rebuild), and the chain precipitation → water map →
  humidity as an idea for M18 and after.
- Not verified: whether it accepts an existing heightmap, and whether it is still
  maintained (README names 0.20.0; no dates seen).

### GRASS GIS
- `r.watershed` is very good: accumulation, drainage direction, basins, streams, MFD or D8,
  least-cost search, no sink filling needed.
- Against it: a large install, GPL, and the region is treated as a bounded rectangle.
  Whether rivers can cross the 180° seam of a global raster is not verified. Headless use
  with a temporary project is not verified either.
- Recommendation: implement the standard method ourselves in a pure directory
  (`src/hydro`): bridge depressions with Priority-Flood (Barnes et al. 2014), then
  accumulate flow (D8 or MFD), with sphere cell areas, east-west wrap, and the M18
  precipitation as weight. About 300 lines of TypeScript; a 1440×720 grid is about a
  million cells. Use GRASS once as a cross-check on a test DEM, not as a dependency.

### Civs (ftomassetti)
- Dormant since September 2016, experimental. Reads worlds from "lands", a predecessor
  generator; no bridge is sensible.
- Ideas worth taking: the ladder band → tribe → chiefdom → state; the transition nomadic →
  semi-sedentary → sedentary; migration towards better land; groups splitting; settlements
  founded and abandoned; language development per group.

### histsim (djeyprott/sim)
- Simulates populations as cohorts per (cell, culture, language) with age-sex pyramids,
  migration by push and pull, language splits and sound change, farming, diseases, towns up
  to empires, wars, trade with scarcity prices, religions. Monthly base tick, yearly
  systems in a fixed phase order (climate, environment, production, markets, demography,
  migration, culture and technology, polities, agents, events).
- It already has the owner's three requirements: one simulation state behind a small API
  (create, step, save, load, read, hash, apply command); a counter-based RNG keyed on
  (seed, tick, stream, entity); binary snapshots with world hash and checksum; CI compares
  state hashes across Linux, macOS and Windows.
- Against a bridge: icosahedral geodesic grid (163,842 cells), no import of external
  worlds, its own one-box climate, and by design "no historical seeding: every run grows
  from a generic forager start". A bridge needs a fork that resamples a Demiurg world onto
  its grid. Young project (87 commits).
- Has user interventions at given years (`--at YEAR:ACTION`), which is steering, not a
  target end state.

### histsim (rossbalch)
- "Fantasy history simulator" on planets from World Orogen: species and farming, language
  families with sound laws, settlements, trade routes, seafaring, realms, faiths,
  disasters, mining.
- Reads planets from a documented bundle format, scenarios are TOML, has save, resume and
  branches, runs as a local HTTP server or a Tauri app. A Demiurg → bundle exporter looks
  feasible (bundle format: `docs/reference/bundle-format.md` in that repo, not yet read).
- Against it: the README says no licence file exists while the sidebar says GPL 3.0
  (clarify before any use); alpha 0.1; no users yet.

## Start and end state both given

None of the surveyed programs can do this, and it cannot be solved exactly: forward
simulations of this kind are chaotic, so there is no way to compute the run that ends in a
given state. A practical combination:

1. **Anchors.** The owner fixes events at given years ("realm X exists in year 800 with
   this capital"). The simulation fills the gaps between anchors.
2. **Pull towards the target.** Decisions are weighted towards the end state, for example
   cheaper expansion inside the later borders, with the weight growing towards the end.
3. **Selection over many runs.** Run several seeds, keep the best at each snapshot, continue
   from there (sequential Monte Carlo). This is the main reason seeds and snapshots are
   needed.
4. **Backwards derivation where it is cheap.** Some things follow from the end state
   without simulation, for example a language family tree from today's language areas, or
   founding order of towns from site quality.

The result will match the canon only coarsely (who holds which region, which language
where). The final step is to snap to the canon and report the difference: "the simulation
does not explain these three borders; an event is missing here". That report is itself
useful for worldbuilding.

## Shared data structure

The world file from M3 (ZIP with `manifest.json`, `world.json`, `layers/`, `cache/`, input
hash for the climate cache) is the right base. Missing for phase 2:

- **Layer registry.** Every module declares its inputs and outputs. Each derived layer
  stores the hash of its inputs, the module version and the seed. That gives "stale,
  recompute" per stage, in the order constellation → climate → 2D temperature → moisture →
  hydrology → biomes → resources → settlements → history.
- **Origin per object.** Every object (river, town, border, language) is either `authored`
  or `generated`. Generators never overwrite authored objects and must work around them.
  This is the most important rule: the owner's canon always wins.
- **World seed.** One seed in `world.json`. Each module derives its own random stream as a
  function of (seed, module, entity, tick), not from one sequential stream, so adding a
  module does not change the numbers of the others.
- **History.** Inside the world file: key snapshots every N years (entity tables in full,
  rasters as sparse differences) plus an event log. A time slider on the globe reads them;
  the Obsidian plugin could show a region "as of year X".

Grid note: 1440×720 is 0.25°, about 28 km at the equator. That is fine for climate and for
major rivers. Settlements are point objects, not raster cells. A history simulation would
run on regions or on a coarser grid derived from the raster.

## Worth deciding before M8 (file format)

M8 touches the world file anyway. Reserving two things there would avoid a format
migration later; both are format changes and therefore the owner's decision (not decided):

- a `seed` field in `world.json`;
- a generic layer registry with `origin` and input hash instead of fixed layer names.

## Sources

- https://github.com/Azgaar/Fantasy-Map-Generator
- https://github.com/Mindwerks/worldengine
- https://grass.osgeo.org/about/license/
- https://grass.osgeo.org/grass-stable/manuals/r.watershed.html
- https://github.com/ftomassetti/civs
- https://github.com/djeyprott/sim
- https://github.com/rossbalch/histsim
