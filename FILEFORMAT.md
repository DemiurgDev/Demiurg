# The `.world` file format, version 1

A `.world` file holds one world: the parameters of the planet and its sky, the map and the countries. It is a
ZIP container. The reference implementation is `src/world/` (pure TypeScript, no DOM); where this page and the
code disagree, the code is right and the page needs a fix.

```
npm run -s world -- inspect <file>     # summary: grid, entries, land share, regions, unknown content
npm run -s world -- validate <file>
```

## Container

Plain ZIP, compression methods 0 (stored) and 8 (deflate); no ZIP64, no encryption. Entry checksums are
verified on reading. The writer uses a fixed timestamp, so equal worlds give equal bytes.

| Entry | Content | Required |
|---|---|---|
| `manifest.json` | what the file is | yes |
| `world.json` | parameters, sea level, countries | yes |
| `layers/elevation.i16` | height of every cell | yes |
| `layers/regions.u16` | country of every cell | yes |
| `cache/climate.json` | derived climate data | no |
| anything else | kept unchanged when the file is saved again | no |

Limits of the reader, uncompressed: `manifest.json` 1 MB, `world.json` 64 MB, each layer exactly
2 × width × height bytes, everything else together 256 MB.

## `manifest.json`

```json
{
  "format": "demiurg-world",
  "formatVersion": 1,
  "minReaderVersion": 1,
  "grid": { "width": 1440, "height": 720 },
  "entries": ["manifest.json", "world.json", "layers/elevation.i16", "layers/regions.u16", "cache/climate.json"],
  "layers": [
    { "id": "elevation", "entry": "layers/elevation.i16", "kind": "i16", "origin": "authored" },
    { "id": "regions", "entry": "layers/regions.u16", "kind": "u16", "origin": "authored" },
    { "id": "climate", "entry": "cache/climate.json", "kind": "json", "origin": "generated",
      "module": "climate", "moduleVersion": 2, "inputHash": "f9deed34ed261503" }
  ]
}
```

`entries` lists every entry written; a listed entry that is missing makes the file corrupt.

### The layer registry

`layers` is optional: one record per raster or cache entry.

| Key | Meaning |
|---|---|
| `id` | name of the layer |
| `entry` | the entry that holds it |
| `kind` | `i16`, `u16` (rasters, coded as below) or `json` |
| `origin` | `authored` (the user's work) or `generated` (made by a module from other data) |
| `module`, `moduleVersion` | generated layers: what made it |
| `inputHash` | generated layers: hash of what it was made from |
| `seed` | generated layers: the seed, when the module used one |

**What `origin` promises: a generator never overwrites an authored layer or object.** It works around it, and may
replace only what is `generated`. The two rasters are always written as `authored`, whatever a record in the file
said, because the user can paint them.

The entry names of the layers above are fixed: a file without a registry, or with a wrong one, is read by them. The
following is reported on opening, one line each, and never stops the file from opening:

| Found | What happens |
|---|---|
| `layers` is not a list | ignored, replaced by the next save |
| a record without an `entry` name | kept as it is |
| the entry is not in the file | the record is dropped by the next save |
| a fixed entry with another `kind` | read as the fixed kind, corrected by the next save |
| a second record for a fixed entry | ignored, dropped by the next save |
| only the record of the cache names another input | the cache is kept, the record corrected by the next save |

A climate cache that has a record and was made from another input than this world is dropped without a report: after a
recalibration of the model that is true of every cache saved before.

For the three entries above, every key of the first table is written anew on each save, whatever the record said;
a wrong `id` or `origin` there is not reported. A record for an entry this version does not know is kept as it is and not checked further, except that the entry must
be there. Unknown keys inside a record are kept too.

## The grid

An equirectangular raster with `width = 2 × height`, so a cell spans the same angle in latitude and
longitude. Row 0 is the northernmost row, column 0 starts at −180°, and the cell index is
`row × width + column`. The height is between 2 and 4320; the app creates 720 rows (0.25°, about 28 km at
Earth size) or 1440 rows (0.125°).

## Layers

Both layers are 16-bit, coded per row as differences and split into two byte planes:

1. In each row, the first value is stored as it is and every further value as the difference to its western
   neighbour, both wrapped to 16 bits.
2. The coded words are stored as all low bytes (in cell order) followed by all high bytes.

To decode, rebuild each 16-bit word from the two planes and add up along each row, wrapping to 16 bits.

- `layers/elevation.i16`: signed height in metres. **A cell is land when its height is above the sea level**;
  there is no separate land mask.
- `layers/regions.u16`: the `index` of the country that owns the cell, 0 for none.

## `world.json`

```json
{
  "params": { "name": "…", "planet": {}, "sun": {}, "guest": {}, "ring": {}, "moons": {}, "model": {} },
  "seaLevelM": 0,
  "regions": [{ "index": 1, "id": "nordland", "name": "Nordland", "color": "#257de0", "kind": "optional" }],
  "retiredRegionIds": ["deleted-country"],
  "checkpoints": { "source": "my-checkpoints.json", "config": { "version": 1, "pruefpunkte": [] } },
  "seed": 77,
  "generator": { "name": "noise", "version": 1, "oceanTarget": 0.7, "grid": { "width": 1440, "height": 720 } }
}
```

### Seed and generator

`seed` is a whole number from 0 to 999 999 999, the one random seed of the world. Every new world gets one. A file
without the key has none and gets one when it is next saved; opening it changes nothing. The example Earth inside the
app is such a file: it has no fixed seed, so every copy saved from it gets its own, and the committed fixture never
changes. The seed is not a model input and does not enter the input hash of `cache/climate.json`. Modules that need
random numbers must take them from `streamSeed(seed, module, entity, tick)` in `src/world/seed.ts`, never from one
sequential stream; no module does yet.

`generator` is there only when the map was made at random: with the seed, everything needed to make that map again
(`name` and a whole number as `version` are required; `oceanTarget` is the wanted ocean share, `version` rises when
the same seed would give other heights). It describes how the world began, not the map after later edits or refining.
A generator this version does not know is kept as it is.
The synthetic test worlds of `world -- new` store their seed but no `generator`.

An unusable `seed`, a `generator` without such a `name` and `version`, and a `generator` in a file without a usable
seed are reported on opening and dropped. The Obsidian plugin uses neither these keys nor the layer registry. `formatVersion`
stays 1: all three are additive.

### Countries

| Key | Meaning |
|---|---|
| `index` | value in the regions layer, 1 to 65535, unique |
| `id` | stable slug (`a-z`, `0-9`, `-`, not starting with `-`; at most 64 characters), unique; note links use it |
| `name` | display name |
| `color` | `#rrggbb` |
| `kind` | optional free text |

`retiredRegionIds` lists the ids of deleted countries, so that an id is never handed out a second time. It is
written only when not empty.

### Checkpoints

`checkpoints` is optional: the checkpoint set of this world, loaded in the tab "Prüfpunkte & Azgaar", and the name
of what it was loaded from (`source`). `config` has the layout of `config/pruefpunkte.json`; its shape rules are in
`src/world/checkpoints.ts`. A world without the key uses `config/pruefpunkte.json`. An unusable value is reported
on opening, ignored, and dropped by the next save. Checkpoints are not a model input: they change what is reported
about a run, never its numbers, so they do not enter the input hash of `cache/climate.json`. The Obsidian plugin
ignores the key. `formatVersion` stays 1: the key is additive.

### Parameters

The groups and their keys are the `Params` type in `src/model/params.ts`:

| Group | Keys |
|---|---|
| `planet` | `obliquityDeg`, `radiusRE`, `gravityMode` (`g` or `rho`), `gravityG`, `densityGcm3`, `dayHours`, `eccentricity`, `semiMajorAU`, `perihelionDeg`, `landMode` (`uniform`, `earth` or `map`), `oceanFraction` |
| `sun` | `luminosity` (in Sun luminosities), `massMsun` |
| `guest` | `enabled`, `massA`, `massB`, `semiMajorAU`, `eccentricity`, `inclinationDeg`, `nodeDeg`, `argPeriDeg`, `cyclePhase`, `brightThreshold` |
| `ring` | `enabled`, `innerRP`, `outerRP`, `transmission`, `slantPath`, `particleAlbedo` |
| `moons` | `fallEnabled`, `fallRadiusKmAtEarth`, `fallDiameterKm`, `fallDensity`, `mainEnabled`, `mainSynodicDays`, `resonanceEnabled`, `resonanceRatio`, `resonanceRefDays` |
| `model` | only the constants of the climate model that differ from the calibrated defaults |

A missing parameter gets today's default, an invalid one too and is reported. `model` is stored sparsely, so a
later recalibration reaches existing worlds.

## `cache/climate.json`

Derived data of the last model run: the band tables and the continentality weight of every cell, so that a
reader without the climate model (the Obsidian plugin) can rebuild the temperature layers. It names the input
it was computed from (`inputHash`) and is ignored when that no longer matches. Deleting it loses nothing. Its
layout is described at the top of `src/climate2d/cache.ts` and may change with the model.

## Compatibility rules

- Unknown entries and unknown keys at any depth of `manifest.json` and `world.json` are kept when a file is
  saved.
- A file whose `minReaderVersion` is newer than the reader's is refused.
- A file with a newer `formatVersion` and a readable `minReaderVersion` opens read-only.
- Older versions are lifted by a chain of migrations (`src/world/migrate.ts`). One committed sample file per
  version (`tests/fixtures/v1-mini.world`) must stay readable.
