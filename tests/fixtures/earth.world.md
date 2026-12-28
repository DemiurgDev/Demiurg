# earth.world: source and citation

`earth.world` is the Earth test world of the map → climate coupling (M10): a 1440 × 720 world
(0.25° cells) with the Earth preset, land mode `map`, sea level 0 m. It is built by
`scripts/earth-fixture.ts` (`npm run -s fixture:earth`) and never edited by hand.

## Data

ETOPO 2022 Global Relief Model, 60 arc-second grid, ice-surface version.

> NOAA National Centers for Environmental Information. 2022: ETOPO 2022 15 Arc-Second Global
> Relief Model. NOAA National Centers for Environmental Information.
> DOI: 10.25921/fd45-gt74. Accessed 2026-12-20.

- Served by the ERDDAP server of NOAA PIFSC OceanWatch, dataset `ETOPO_2022_v1_60s`
  ("Bathymetry and Topography, NCEI ETOPO 2022, 60 Arc-Second, Global (Ice Surface)").
- Request (thinned on the server, every 15th point from index 7 in latitude and longitude):
  `https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.dods?z[7:15:10792][7:15:21592]`
- Downloaded 2026-12-20, 4 164 713 bytes (OPeNDAP binary), FNV-1a 64 `13a1561f7636607d`. The raw
  file is kept out of git (`.cache/etopo/`); the fixture is 1 292 430 bytes.
- Licence: CC0 1.0 (public domain) according to NCEI's metadata record for ETOPO 2022, read
  2026-12-27; citation and link in THIRD-PARTY.md. The ERDDAP server's own notice says the data
  "may be used and redistributed for free but is not intended for legal use, since it may contain
  inaccuracies".

## What the fixture is and is not

- Each cell holds one 60″ sample at its centre, rounded to whole metres with the sign kept, so
  a cell is land exactly when ETOPO is above 0 m. Land share of the sphere: 29.09 %.
- Ice surface: the Antarctic and Greenland ice sheets and the ice shelves are land. Water
  surfaces below sea level (Caspian Sea) are ocean; lakes above sea level are land.
- It is a test input for land fractions per latitude band, not a map for navigation or for
  coastlines: a 0.25° point sample misses small islands and narrow straits.
