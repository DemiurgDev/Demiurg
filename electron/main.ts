// Electron main process: one window around the unchanged single-file web build (dist/index.html over file://).
// Contract: the renderer runs with contextIsolation, sandbox and no nodeIntegration; it reaches the disk only through
// the IPC calls of preload.ts (open, save, saveAs, takePending, and the four of the recent-files list), whose logic
// is host.ts (granted paths, temp-plus-rename; the list is recent.ts, kept in the user-data dir); every request for a file: URL outside dist/ is cancelled, so the page cannot read other files.
// One instance per user-data dir: a second launch hands its .world argument to the running window (event
// "demiurg:pending", also when it comes before the window exists) and quits. The page may only reload itself; it may not navigate elsewhere, open
// windows, ask for permissions or load anything from the network. Switches: --user-data-dir=<dir> (tests, a
// portable install) and DEMIURG_HIDE_WINDOW=1 (tests: the window stays hidden and keeps rendering).
// Not captured: no prompt on closing with unsaved changes (the draft keeps them), no menu.
import { app, BrowserWindow, dialog, ipcMain, Menu, session, type IpcMainInvokeEvent } from 'electron';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { worldFileArg } from './files';
import { createHost } from './host';
import { createRecent } from './recent';

const DIST = join(__dirname, '..', 'dist');
const INDEX = join(DIST, 'index.html');
const FILTERS = [{ name: 'Demiurg (.world)', extensions: ['world'] }];
const hidden = process.env.DEMIURG_HIDE_WINDOW === '1';

const udd = process.argv.find((a) => a.startsWith('--user-data-dir='));
if (udd) app.setPath('userData', resolve(udd.slice('--user-data-dir='.length)));

let win: BrowserWindow | null = null;

const host = createHost({
  async open() {
    const r = win ? await dialog.showOpenDialog(win, { properties: ['openFile'], filters: FILTERS }) : null;
    return r && !r.canceled && r.filePaths[0] ? r.filePaths[0] : null;
  },
  async saveAs(suggestedName) {
    const r = win ? await dialog.showSaveDialog(win, { defaultPath: suggestedName, filters: FILTERS }) : null;
    return r && !r.canceled && r.filePath ? r.filePath : null;
  },
}, createRecent(join(app.getPath('userData'), 'recent-files.json')));

/** Requests the page may make: its own file under dist/, data:, blob: and devtools: URLs; nothing else. */
function allowed(url: string): boolean {
  if (/^(data|blob|devtools):/i.test(url)) return true;
  if (!/^file:/i.test(url)) return false;
  try {
    return urlPath(url).startsWith(key(resolve(DIST) + sep));
  } catch {
    return false;
  }
}

const key = (s: string): string => (process.platform === 'win32' ? s.toLowerCase() : s);
/** The file a file: URL names, as a comparable path; throws on any other URL. */
const urlPath = (url: string): string => key(resolve(fileURLToPath(url.split(/[?#]/)[0])));

/** The app's own page, whatever its query. Paths are compared, not URL texts: Node writes "~" as %7E, Chromium does not. */
function isIndex(url: string | undefined): boolean {
  try {
    return url !== undefined && urlPath(url) === key(resolve(INDEX));
  } catch {
    return false;
  }
}

function fromOurPage(e: IpcMainInvokeEvent): void {
  if (!win || e.sender !== win.webContents || !isIndex(e.senderFrame?.url)) throw new Error('IPC from an unknown page');
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'Demiurg',
    show: !hidden,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: !hidden,
    },
  });
  win.on('page-title-updated', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // the only navigation is the page loading itself again (the language switch)
  win.webContents.on('will-navigate', (e) => {
    if (!isIndex(e.url)) e.preventDefault();
  });
  win.on('closed', () => (win = null));
  void win.loadFile(INDEX);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const first = worldFileArg(process.argv, process.cwd());
  if (first) host.queue(first);

  app.on('second-instance', (_e, argv, cwd) => {
    const f = worldFileArg(argv, cwd);
    if (f) host.queue(f);
    if (!win) return;
    if (f) win.webContents.send('demiurg:pending');
    if (win.isMinimized()) win.restore();
    if (!hidden) win.focus();
  });

  ipcMain.handle('demiurg:open', (e) => (fromOurPage(e), host.open()));
  ipcMain.handle('demiurg:save', (e, path: unknown, bytes: unknown) => (fromOurPage(e), host.save(path as string, bytes as Uint8Array)));
  ipcMain.handle('demiurg:save-as', (e, name: unknown, bytes: unknown) => (fromOurPage(e), host.saveAs(String(name), bytes as Uint8Array)));
  ipcMain.handle('demiurg:take-pending', (e) => (fromOurPage(e), host.takePending()));
  ipcMain.handle('demiurg:recent', (e) => (fromOurPage(e), host.recent()));
  ipcMain.handle('demiurg:open-recent', (e, path: unknown) => (fromOurPage(e), host.openRecent(path as string)));
  ipcMain.handle('demiurg:remember', (e, path: unknown) => (fromOurPage(e), host.remember(path as string)));
  ipcMain.handle('demiurg:clear-recent', (e) => (fromOurPage(e), host.clearRecent()));

  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !allowed(d.url) }));
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
