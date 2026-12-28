# Third-party software and data

Demiurg's own code and documentation are under the MIT License (`LICENSE`). This file lists what else is
in the repository and in the built program.

## Libraries built into the program

The single HTML file, the desktop app and the Obsidian plugin contain these two libraries.

### three.js 0.187.0

<https://threejs.org>

```
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### fflate 0.8.4

<https://github.com/101arrowz/fflate>

```
MIT License

Copyright (c) 2026 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.```

## Desktop app: Electron and Chromium

The desktop app runs on [Electron](https://www.electronjs.org) 45 (MIT License, © Electron contributors,
© GitHub Inc.), which contains [Chromium](https://www.chromium.org) (BSD 3-Clause License and the licences
of its components) and [Node.js](https://nodejs.org) (MIT License and the licences of its components).
An Electron distribution carries the full texts in its files `LICENSE` and `LICENSES.chromium.html`; a
Demiurg package must keep both.

## Data

### ETOPO 2022 (elevation)

NOAA National Centers for Environmental Information. 2022: *ETOPO 2022 15 Arc-Second Global Relief Model.*
<https://doi.org/10.25921/fd45-gt74>. Public domain under CC0 1.0 according to NCEI's
[metadata record](https://www.ncei.noaa.gov/access/metadata/landing-page/bin/iso?id=gov.noaa.ngdc.mgg.dem:etopo_2022)
(read 2026-12-27). Not for navigation.

Used for: the Earth test world `tests/fixtures/earth.world`, the example Earth inside the app
(`config/example-earth.world`) and the Earth land table `src/model/earthLand.ts`. The values are a coarse
resampling; see `tests/fixtures/earth.world.md`.

### CRU CL v2.0 (climatology, calibration targets)

New, M., Lister, D., Hulme, M. and Makin, I. (2002): *A high-resolution data set of surface climate over
global land areas.* Climate Research 21, 1–25. <https://doi.org/10.3354/cr021001>. Source: Climatic
Research Unit, University of East Anglia, <https://crudata.uea.ac.uk/cru/data/hrg/>.

CRU makes its gridded datasets available under the
[Open Database License](https://opendatacommons.org/licenses/odbl/1-0/) (individual contents under the
Database Contents License), with attribution and share-alike. The entries with source `cru` in
`config/calibration-targets.json` are zonal means derived from CRU CL v2.0 and are offered under the same
terms. The raw files are not part of the repository.

### Weather station normals (checks of the temperature layer)

The stations of `config/stations.json` carry a link to their source each: WMO Climatological Normals
(NOAA NCEI), the Japan Meteorological Agency, the Meteorological Service Singapore, and Environment and
Climate Change Canada (as cited by Wikipedia). Only January and July mean temperatures are used.

### Köppen-Geiger classes (checks of the moisture layers)

The dry or wet class of the regions in `config/moisture-regions.json` was read off the world map of Peel,
M. C., Finlayson, B. L. and McMahon, T. A. (2007): *Updated world map of the Köppen-Geiger climate
classification.* Hydrology and Earth System Sciences 11, 1633–1644. No map data is included. The share of
land rain that stems from evaporation on land (40 %) is from van der Ent, R. J., Savenije, H. H. G., Schaefli, B.
and Steele-Dunne, S. C. (2010): *Origin and fate of atmospheric moisture over continents.* Water Resources
Research 46, https://doi.org/10.1029/2010WR009127.

## Methods

The sea-ice scheme follows Wagner, T. J. W. and Eisenman, I. (2015), *How climate model complexity
influences sea ice stability*, Journal of Climate 28. Only the published method is used, no code.

## Development tools

Needed to build and test, not part of the program: TypeScript and playwright-core (Apache-2.0); Vite,
vite-plugin-singlefile, Vitest, esbuild, tsx, obsidian-launcher, electron-builder and the type packages (MIT).
Their licence texts are in `node_modules/` after `npm install`.

The Windows installer is made with [NSIS](https://nsis.sourceforge.io) (zlib/libpng licence), which
electron-builder downloads on the first build.
