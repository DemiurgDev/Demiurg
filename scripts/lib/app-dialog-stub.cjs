// Required into the Electron main process by scripts/app-smoke.mjs (Electron's -r, the way Playwright loads its own
// loader) before electron/main.ts runs, so no native dialog can ever open during the test, not even a confirm the
// page shows at start-up. Electron shows the page's window.confirm through dialog.showMessageBox, so that is stubbed
// too. Answers come from globalThis.__dlg, which the test fills through app.evaluate: open / save are queues of paths
// (empty = cancel), confirm a list of { re, accept } (regex source); the start-up confirms come from the environment
// variable DEMIURG_SMOKE_CONFIRM (JSON of that list). Every call is recorded in calls / seen; an unannounced message
// box is answered "cancel" and recorded as "UNEXPECTED <text>".
const { dialog } = require('electron');

const q = (globalThis.__dlg = { open: [], save: [], confirm: JSON.parse(process.env.DEMIURG_SMOKE_CONFIRM || '[]'), calls: [], seen: [] });

dialog.showOpenDialog = async () => {
  q.calls.push('open');
  const p = q.open.shift();
  return p ? { canceled: false, filePaths: [p] } : { canceled: true, filePaths: [] };
};
dialog.showSaveDialog = async (_w, o) => {
  q.calls.push(`save:${(o && o.defaultPath) || ''}`);
  const p = q.save.shift();
  return p ? { canceled: false, filePath: p } : { canceled: true, filePath: '' };
};
dialog.showMessageBox = async (w, o) => {
  const text = String(((o || w || {}).message) || '');
  const k = q.confirm.findIndex((c) => new RegExp(c.re).test(text));
  if (k < 0) {
    q.seen.push(`UNEXPECTED ${text}`);
    return { response: 1, checkboxChecked: false };
  }
  const [c] = q.confirm.splice(k, 1);
  q.seen.push(text);
  return { response: c.accept ? 0 : 1, checkboxChecked: false };
};
for (const f of ['showOpenDialogSync', 'showSaveDialogSync', 'showMessageBoxSync', 'showErrorBox']) {
  dialog[f] = (...a) => {
    q.seen.push(`UNEXPECTED ${f} ${JSON.stringify(a.at(-1) ?? '')}`);
    return f === 'showMessageBoxSync' ? 1 : undefined;
  };
}
