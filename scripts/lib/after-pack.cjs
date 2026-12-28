// after-pack.cjs: electron-builder's afterPack hook (electron-builder.yml). With a folder as electronDist it
// keeps Electron's demo app and version file, which the download it replaces would not have had.
const { rmSync } = require('node:fs');
const { join } = require('node:path');

exports.default = async ({ appOutDir }) => {
  for (const f of ['resources/default_app.asar', 'version']) rmSync(join(appOutDir, f), { force: true });
};
