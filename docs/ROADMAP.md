# Demiurg roadmap

One milestone = one focused agent session that leaves the app working and ends with a
verification an agent can run alone. Design decisions: [ARCHITECTURE.md](ARCHITECTURE.md).

**How to work on a milestone:** open a fresh session and type `/milestone M3` (or ask for
"milestone M3"). The brief is `docs/milestones/M3.md`; read only that file, not all of them.
When a milestone is done, set its status here and in its file, and note anything the next
milestone must know under "Notes" in that file.

## Done before the roadmap

- **Dev harness** (done): `npm run check | sim | map | smoke`, agent rules, this roadmap.
- **[M0](milestones/M0.md) · Tipping-threshold map** (done): tilt × sun luminosity, with the
  snowball threshold and a safety buffer.

## Milestones

| ID | Title | Size | Depends on | Status |
|---|---|---|---|---|
| [M1](milestones/M1.md) | Guard rails: goldens, boundaries, agent rules | S | - | done |
| [M2](milestones/M2.md) | Demiurg rename and i18n scaffold | S | M1 | done |
| [M3](milestones/M3.md) | World document and container | M | M1 | done |
| [M4](milestones/M4.md) | Map core: brush, undo, band aggregation | M | M3 | done |
| [M5](milestones/M5.md) | Store-free GlobeViewer | M | M1 | done |
| [M6](milestones/M6.md) | Compositor and read-only Karte tab | S | M4, M5 | done |
| [M7](milestones/M7.md) | Painting on the globe | M | M6 | done |
| [M8](milestones/M8.md) | Open, save, draft | S | M7 | done |
| [M9](milestones/M9.md) | Electron shell | M | M8 | done |
| [M10](milestones/M10.md) | Coupling A: Recompute from the map | M | M7 | done |
| [M11](milestones/M11.md) | 2D temperature (diagnostic) | M | M10 | done |
| [M12](milestones/M12.md) | Regions: draw countries | M | M7, M8 | done |
| [M13](milestones/M13.md) | Obsidian plugin: globe view and test vault | M | M5, M12 | done |
| [M14](milestones/M14.md) | Obsidian links in both directions | S | M13 | done |
| [M15](milestones/M15.md) | Real-Obsidian end-to-end test | S | M14 | done |
| [M16](milestones/M16.md) | Constellation model: star, distance, year | M | M1 | done |
| [M17](milestones/M17.md) | Creation flow UI | M | M12, M16, M24 | done |
| [M18](milestones/M18.md) | Moisture index and zones per cell (experimental) | M | M11, M23 | done |
| [M19](milestones/M19.md) | Legacy UI bilingual, part 1: sidebar, schema, charts | M | M17 | done |
| [M20](milestones/M20.md) | Legacy UI bilingual, part 2: views, plugin, model notes | M | M18, M19 | done |
| [M21](milestones/M21.md) | English docs, limits, licences | S | M11, M17, M23 | done |
| [M22](milestones/M22.md) | Packaging and release 0.1.0 | M | M9, M14, M20, M21 | done |
| [M23](milestones/M23.md) | Recalibration against the real Earth | L | M11 | done |
| [M24](milestones/M24.md) | Fine grid: 2880×1440 as a choice | M | M12 | done |
| [M25](milestones/M25.md) | Time axis in Earth days: the step count follows the year | S | M16 | done |
| [M26](milestones/M26.md) | Winds for the moisture layers | L | M18, M23 | done |
| [M27](milestones/M27.md) | File format: world seed and layer registry | M | M22 | done |
| [M28](milestones/M28.md) | Last changes before 0.1.0 | M | M22, M26, M27 | todo |

Order of work: guard rails first, then one vertical slice (world file → map core → globe →
painting → saving → desktop shell → recompute → 2D temperature → countries → plugin → links),
then constellation, moisture, legacy translation, docs and release. M16 (constellation
model) depends only on M1 and can be pulled forward. M23 (recalibration, added after the M10 and M11 reviews) changes
the calibrated model values and the goldens; it runs before M18 and M21 and is best done before M16, so that
later milestones pin their numbers against the new calibration. M24 (fine grid, decided by the owner after M12) is
independent of the physics; done before M17, which takes the grid choice into its guided path. M25 (step length
of one Earth day at every year length, decided by the owner after the M16 review) is best done before M17, which
otherwise rewords day labels that M25 makes right. M26 to M28 (owner decisions of 2026-12-28, after M22) come
before 0.1.0 is published: M26 and M27 are independent of each other, M28 comes last and ends with the release
run.

## Open items

Known defects, deferred fixes, things never checked by hand and extra owner decisions are
collected in [OPEN.md](OPEN.md), grouped by the milestone that will take them.

## After 0.1.0

Ideas for phase 2 (hydrology, ecology, civilisation, historical simulation, a survey of
existing programs): [PHASE2.md](PHASE2.md). Nothing in it is decided or scheduled.

## Waiting for the owner

Approvals that block a milestone:
- **M9:** Electron download approved by the owner on 2026-12-20 (see the M9 brief).
- **M22:** done. The owner approved the download of electron-builder and its Windows helpers on 2026-12-28.
- **M10:** download of a small Earth elevation subset from NOAA (ETOPO 2022, CC0) approved by the owner on
  2026-12-20 (see the M10 brief).
- **M15:** done. The owner approved the download of Obsidian 1.16.2 (250 MB, `.cache/obsidian/`, not in the repo) and
  the devDependency `obsidian-launcher` on 2026-12-23 (see the M15 brief).
- **M23:** done. The owner approved the download of CRU CL v2.0 (13.5 MB, `.cache/cru/`, not in the repo) and the
  update of the goldens on 2026-12-21 (see the M23 brief, "Result").

Before the first public push:
- Decided on 2026-12-27 (M21): licence MIT, copyright holder "Demiurg Dev"; material from the owner's private
  world does **not** become public. The program ships Earth plus invented demo worlds, and the git history was squashed
  into one commit without that material (both done 2026-12-28).
- Still needed: the GitHub account.

Open product questions (defaults apply until answered):
- Obsidian behaviour in 0.1: viewer and linker only, globe in the right sidebar, it follows
  the active note, a note claims a country through the property `demiurg-region` or by
  carrying the country's name, a click on a country without a note asks before creating one.
- Are provinces, overlapping claims or cities as linkable points needed soon? (Border resolution is decided:
  0.25° by default, 2880×1440 as a choice per world since M24.)
- May the precipitation layer ship as "experimental" if it fails its Earth checks? (M18 is done: the brief's six
  checks pass, but the layer is wrong on a continental scale and ships as two separate layers marked "(exp.)";
  decided on 2026-12-28: M26 improves the winds before 0.1.0. M26 is done and did not meet its brief in full;
  decided the same day: the layers stay visible as "(exp.)", see `docs/OPEN.md`, "Moisture layers (M18, M26)".)
- Is an unsigned Windows installer acceptable for 0.1, with macOS and Linux later?
- Decided on 2026-12-27: the Azgaar export stays, and the checkpoints stay with neutral example criteria.
