// obsidian-shim.cjs: runs inside the test Obsidian's main process, before Obsidian's own code (M15).
// Why: a second Obsidian on the same account reaches into the first one. It registers itself as the target of
// obsidian:// links (HKCU\Software\Classes\obsidian), it shares one named pipe per Windows user with every other
// Obsidian (a second launch hands its URL to whoever holds the pipe, so to the owner's real vault), it opens
// links through the system, and it takes the focus. Contract: obsidian-sandbox.mjs packs this file as main.js of
// `<profile>/obsidian-<version>.asar`, where Obsidian's loader looks for an update of itself; the shim closes those
// ways out, checks that each patch took, and only then runs Obsidian's own, unmodified app archive.
// It must fail closed. An error in here ends the process. A shim that is missing or does not parse never gets that
// far, and the loader then falls back to resources/obsidian.asar; so the sandbox keeps that archive under another
// name (options.json: `asar`), which only this shim knows, and the fallback finds nothing to run.
// It writes one line per event to `<profile>/sandbox.log`: `loaded <pid> <pipe user>`, `external <url>`,
// `path <file>`, `protocol` (Obsidian tried to register the link handler).
'use strict';
try {
  const { app, shell, screen } = require('electron');
  const fs = require('fs'), os = require('os'), path = require('path');
  const { show, asar } = require('./options.json');
  const profile = app.getPath('userData');
  const log = (line) => fs.appendFileSync(path.join(profile, 'sandbox.log'), `${line}\n`);
  const patch = (o, name, f) => {
    o[name] = f;
    if (o[name] !== f) throw new Error(`${name} cannot be replaced`);
  };

  patch(app, 'isDefaultProtocolClient', () => true);
  patch(app, 'setAsDefaultProtocolClient', () => { log('protocol'); return true; });
  patch(app, 'addRecentDocument', () => {});
  patch(shell, 'openExternal', async (url) => log(`external ${url}`));
  patch(shell, 'openPath', async (p) => { log(`path ${p}`); return ''; });
  const real = os.userInfo(), pipeUser = `demiurg-${path.basename(profile)}`;
  patch(os, 'userInfo', () => ({ ...real, username: pipeUser })); // names the pipe \\.\pipe\obsidian-cli-<user>
  if (!show) {
    app.on('browser-window-created', (_e, w) => {
      patch(w, 'focus', () => {});
      patch(w, 'show', () => {
        w.setPosition(Math.max(...screen.getAllDisplays().map((d) => d.bounds.x + d.bounds.width)) + 200, 0);
        w.showInactive();
      });
    });
  }
  log(`loaded ${process.pid} ${pipeUser}`);

  const appPath = path.join(process.resourcesPath, asar);
  const main = require(path.join(appPath, 'main.js'));
  module.exports = (_shimPath, events) => main(appPath, events);
} catch (e) {
  console.error('obsidian-shim:', e);
  process.exit(1);
}
