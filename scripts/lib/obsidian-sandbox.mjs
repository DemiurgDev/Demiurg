// obsidian-sandbox.mjs: a real Obsidian for tests, kept away from the owner's one (M15). Windows only: the ways a
// second Obsidian reaches into the first (see obsidian-shim.cjs) were read from the Windows code of the pinned version.
// Contract: fetchObsidian() is the only function that downloads the program: the official installer of
// OBSIDIAN_VERSION (250 MB, owner approval 2026-12-23), unpacked by obsidian-launcher into <repo>/.cache/obsidian
// (383 MB), never installed. It checks the maker's signature of Obsidian.exe and then renames the app archive
// (APP_ASAR), so that on a temp profile the program runs nothing without the shim; obsidianExe() knows only a copy that went through
// both. (The launcher also keeps its version list there, 0.4 MB, and fetches it when it is missing.)
// makeSandbox() creates two temp folders: a profile (--user-data-dir: Obsidian's settings, plugins allowed for the
// one vault, updates off, the shim) and a vault (a copy of <repo>/test-vault without its window state, with the built
// plugin from dist-plugin/). start() runs Obsidian on them with every host name blocked and a debugging port;
// openUrl() does what Windows does for a clicked obsidian:// link, a second launch with the URL, but only on a
// profile whose shim is known to run. dispose() ends the started process and removes both folders.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import ObsidianLauncher from 'obsidian-launcher';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** The one Obsidian version the test runs with; the shim was checked against it. */
export const OBSIDIAN_VERSION = '1.16.2';
const CACHE = join(root, '.cache', 'obsidian');
const SHIM = join(root, 'scripts', 'lib', 'obsidian-shim.cjs');
/** Name of Obsidian's app archive in the cached program; its own loader looks for BUILT_IN. */
const APP_ASAR = 'obsidian-shielded.asar', BUILT_IN = 'obsidian.asar';
const PLUGIN_FILES = ['main.js', 'manifest.json', 'styles.css'];

const launcher = () => new ObsidianLauncher({ cacheDir: CACHE, cacheDuration: Infinity });

/** Path of the unpacked program; null when it was never fetched, or not checked and disarmed by fetchObsidian. */
export function obsidianExe() {
  const exe = join(CACHE, 'obsidian-installer', `win32-${process.arch}`, `Obsidian-${OBSIDIAN_VERSION}`, 'Obsidian.exe');
  const res = join(dirname(exe), 'resources');
  return existsSync(exe) && existsSync(join(res, APP_ASAR)) && !existsSync(join(res, BUILT_IN)) ? exe : null;
}

/** Downloads and unpacks Obsidian (what is unpacked already is kept); removed again without the maker's signature. */
export async function fetchObsidian() {
  const exe = await launcher().downloadInstaller(OBSIDIAN_VERSION);
  const signer = signedBy(exe), res = join(dirname(exe), 'resources');
  if (signer.includes('CN=Dynalist Inc,')) {
    if (existsSync(join(res, BUILT_IN))) renameSync(join(res, BUILT_IN), join(res, APP_ASAR));
    return exe;
  }
  rmSync(dirname(exe), { recursive: true, force: true });
  throw new Error(`the downloaded Obsidian.exe is not signed by Dynalist Inc (${signer || 'no valid signature'}); removed`);
}

/** Subject of a file's valid Authenticode signature, else ''. */
export function signedBy(file) {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', '$s = Get-AuthenticodeSignature -LiteralPath $env:SIGNED_FILE; if ($s.Status -eq "Valid") { $s.SignerCertificate.Subject }'], { encoding: 'utf8', env: { ...process.env, SIGNED_FILE: file } });
  return r.status === 0 ? r.stdout.trim() : '';
}

/** The command Windows runs for obsidian:// links ('' = none). Read only. */
export function linkHandler() {
  const r = spawnSync('reg', ['query', 'HKCU\\Software\\Classes\\obsidian\\shell\\open\\command', '/ve'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim().split('\n').pop().trim() : '';
}

/** A minimal asar: { name: text } as one archive (header pickle, then the bytes). */
function packAsar(files) {
  const bodies = Object.entries(files).map(([name, text]) => [name, Buffer.from(text)]);
  let offset = 0;
  const entries = {};
  for (const [name, b] of bodies) {
    entries[name] = { size: b.length, offset: String(offset) };
    offset += b.length;
  }
  const json = Buffer.from(JSON.stringify({ files: entries })), padded = Math.ceil(json.length / 4) * 4;
  const head = Buffer.alloc(16 + padded);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(8 + padded, 4);
  head.writeUInt32LE(4 + padded, 8);
  head.writeUInt32LE(json.length, 12);
  json.copy(head, 16);
  return Buffer.concat([head, ...bodies.map(([, b]) => b)]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** opts.show leaves the window on the screen; opts.language is Obsidian's UI language. */
export async function makeSandbox(opts = {}) {
  if (process.platform !== 'win32') throw new Error('the Obsidian sandbox is Windows only');
  const exe = obsidianExe();
  if (!exe) throw new Error('Obsidian is not in .cache/obsidian');
  const shim = readFileSync(SHIM, 'utf8');
  new Script(`(function (exports, require, module) {${shim}\n})`, { filename: SHIM }); // throws on a syntax error
  const vault = mkdtempSync(join(tmpdir(), 'demiurg-vault-'));
  const dirs = { vault, profile: '' };
  const remove = () => { for (const d of [dirs.vault, dirs.profile]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); };
  try {
    await fill(dirs, exe, shim, opts);
  } catch (e) {
    remove();
    throw e;
  }
  return run(exe, dirs.vault, dirs.profile, remove);
}

/** Fills the vault copy and makes the profile with the shim; names it in dirs.profile as soon as it exists. */
async function fill(dirs, exe, shim, opts) {
  const vault = dirs.vault;
  const source = join(root, 'test-vault');
  cpSync(source, vault, { recursive: true, filter: (p) => !/^\.obsidian[\\/](plugins|workspace.*)$/.test(relative(source, p)) });
  const plugin = join(vault, '.obsidian', 'plugins', 'demiurg');
  mkdirSync(plugin, { recursive: true });
  for (const f of PLUGIN_FILES) copyFileSync(join(root, 'dist-plugin', f), join(plugin, f));

  // the launcher puts `appPath` into the profile, where the loader must find nothing but the shim
  const profile = dirs.profile = await launcher().setupConfigDir({
    appVersion: OBSIDIAN_VERSION, installerVersion: OBSIDIAN_VERSION, vault,
    appPath: join(dirname(exe), 'resources', APP_ASAR), localStorage: { language: opts.language ?? 'de' },
  });
  rmSync(join(profile, APP_ASAR), { force: true });
  const settings = join(profile, 'obsidian.json');
  writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), cli: false }));
  writeFileSync(join(profile, `obsidian-${OBSIDIAN_VERSION}.asar`), packAsar({
    'main.js': shim,
    'options.json': JSON.stringify({ show: !!opts.show, asar: APP_ASAR }),
    'package.json': JSON.stringify({ name: 'demiurg-obsidian-shim', main: 'main.js' }),
  }));
}

/** The handle on one sandbox: start, second launch, shim log, end. */
function run(exe, vault, profile, remove) {
  const flags = [`--user-data-dir=${profile}`, '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
    '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  let proc = null;
  return {
    profile, vault, vaultName: basename(vault), output: '',
    get pid() { return proc?.pid ?? 0; },
    /** Lines the shim wrote, optionally only those of one kind (without the kind). */
    log(kind) {
      const f = join(profile, 'sandbox.log');
      const all = existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : [];
      return kind ? all.filter((l) => l.split(' ')[0] === kind).map((l) => l.slice(kind.length + 1)) : all;
    },
    /** Starts Obsidian; resolves to the debugging port. */
    async start() {
      proc = spawn(exe, [...flags, '--remote-debugging-port=0'], { env, cwd: vault });
      let failed = null;
      proc.on('error', (e) => { failed = e; });
      for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => { this.output += d; });
      const portFile = join(profile, 'DevToolsActivePort'), t0 = Date.now();
      for (; Date.now() - t0 < 30000; await sleep(50)) {
        if (failed) throw failed;
        if (proc.exitCode !== null) throw new Error(`Obsidian ended with code ${proc.exitCode}: ${this.output.slice(-400)}`);
        const shielded = this.log('loaded').length > 0;
        if (!shielded && Date.now() - t0 > 5000) throw new Error(`the shim did not load within 5 s: ${this.output.slice(-400)}`);
        if (shielded && existsSync(portFile)) {
          const port = +readFileSync(portFile, 'utf8').split('\n')[0];
          if (port) return port;
        }
      }
      throw new Error(`no debugging port within 30 s: ${this.output.slice(-400)}`);
    },
    /** Second launch with an obsidian:// URL, as Windows does it for a link; resolves to { code, out }. */
    openUrl(url) {
      if (!this.log('loaded').length || proc?.exitCode !== null) throw new Error('openUrl needs a running, shielded Obsidian');
      return new Promise((done, fail) => {
        const p = spawn(exe, [...flags, url], { env, cwd: vault, timeout: 20000 });
        let out = '';
        for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
        p.on('error', fail);
        p.on('close', (code) => done({ code, out: out.trim() }));
      });
    },
    async dispose({ keep = false } = {}) {
      if (proc?.pid && proc.exitCode === null) {
        const gone = new Promise((r) => proc.once('exit', r));
        spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F']); // our own process tree only
        await Promise.race([gone, sleep(5000)]);
      }
      if (!keep) remove();
    },
  };
}
