// release.mjs: builds every file of a release into release/artifacts/ and checks what came out. It uploads nothing;
// .github/workflows/release.yml runs it and attaches the folder to a draft release.
// Contract: writes only release/ (emptied first), dist/, dist-electron/ and dist-plugin/. Asserted: one version
// (package.json, both manifests, versions.json, the packaged app, the tag when given); exactly the expected files,
// each within a size range; no world but the example Earth, neither as a file in the packages nor embedded in a
// bundle; no path of this machine in the built code; the exe carries the icon made from electron/icon.png; the licence notices in the HTML file and main.js; both
// workflow files parse and run typecheck, test, build and smoke; SHA256SUMS.txt fits. The HTML file passes the
// browser smoke test over file:// before the packages are built (it asserts frame times, which fail on a machine
// busy with fresh packages), and the packaged app, which must hold that same page, passes the desktop test at the
// end (scripts/app-smoke.mjs --exe).
// Not captured: the installer itself is never run (that would install on this machine), so its pages and the .world
// association are untested; a release on GitHub is not tried.
//   node scripts/release.mjs [--tag x.y.z] [--no-smoke]      (npm run -s release:dry)
// Windows only. Exit 0 ok, 1 failed, 2 wrong usage.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stale, wanted } from './version-sync.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'release');
const build = join(out, 'build');
const art = join(out, 'artifacts');
const unpacked = join(build, 'win-unpacked');
const EXAMPLE = join(root, 'config', 'example-earth.world');
const MB = 1e6;

class Failure extends Error {}
const check = (ok, reason) => { if (!ok) throw new Failure(reason); };
const at = (...p) => join(root, ...p);
const read = (...p) => readFileSync(at(...p));

function run(what, script, args = [], env = {}) {
  const t0 = performance.now();
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: root, encoding: 'utf8', maxBuffer: 256 << 20, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', ...env },
  });
  if (r.status !== 0) throw new Failure(`${what} failed:\n${`${r.stdout}${r.stderr}`.trim().split('\n').slice(-20).join('\n')}`);
  console.log(`ok    ${what.padEnd(12)}${((performance.now() - t0) / 1000).toFixed(1)}s`);
}

/** Entry names of a zip file, from its central directory. */
function zipNames(b) {
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  check(e >= 0, 'the portable zip has no central directory');
  const names = [];
  for (let k = 0, p = b.readUInt32LE(e + 16); k < b.readUInt16LE(e + 10); k++) {
    check(b.readUInt32LE(p) === 0x02014b50, 'the portable zip has a broken central directory');
    const n = b.readUInt16LE(p + 28);
    names.push(b.toString('utf8', p + 46, p + 46 + n));
    p += 46 + n + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return names;
}

/** The files of an asar archive: name -> bytes. */
function asarFiles(b) {
  const headerSize = b.readUInt32LE(4), json = b.readUInt32LE(12);
  const header = JSON.parse(b.toString('utf8', 16, 16 + json));
  const files = new Map();
  const walk = (node, prefix) => {
    for (const [name, v] of Object.entries(node.files)) {
      if (v.files) walk(v, `${prefix}${name}/`);
      else if (!v.unpacked) files.set(prefix + name, b.subarray(8 + headerSize + Number(v.offset), 8 + headerSize + Number(v.offset) + v.size));
    }
  };
  walk(header, '');
  return files;
}

const listFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listFiles(join(dir, e.name)).map((f) => `${e.name}/${f}`) : [e.name]));

/** Spellings of this machine's folders as they could appear in built code. */
const localPaths = () =>
  [root, homedir()].flatMap((p) => [p, p.replaceAll('\\', '/'), p.replaceAll('\\', '\\\\')]).map((p) => p.toLowerCase());

function checkWorkflows() {
  // js-yaml comes with electron-builder; only this script reads YAML
  const yaml = createRequire(createRequire(import.meta.url).resolve('app-builder-lib/package.json'))('js-yaml');
  for (const file of ['ci.yml', 'release.yml']) {
    const doc = yaml.load(read('.github', 'workflows', file).toString('utf8'));
    const commands = Object.values(doc?.jobs ?? {}).flatMap((j) => j.steps ?? []).map((s) => s.run ?? '').join('\n');
    for (const step of ['typecheck', 'test', 'build', 'smoke']) {
      check(new RegExp(`check\\b[^\\n]*--only [\\w,]*\\b${step}\\b`).test(commands), `.github/workflows/${file} has no "${step}" step`);
    }
  }
}

function assertArtifacts(version) {
  const sizes = {
    [`Demiurg-Setup-${version}.exe`]: [80 * MB, 250 * MB],
    [`Demiurg-${version}-win-x64-portable.zip`]: [100 * MB, 300 * MB],
    [`demiurg-${version}.html`]: [1 * MB, 6 * MB],
    'main.js': [0.2 * MB, 1.5 * MB],
    'manifest.json': [100, 2000],
    'styles.css': [100, 0.1 * MB],
    'example-earth.world': [statSync(EXAMPLE).size, statSync(EXAMPLE).size],
    LICENSE: [500, 5000],
    'THIRD-PARTY.md': [2000, 50000],
  };
  const have = readdirSync(art).sort().join(', '), want = Object.keys(sizes).sort().join(', ');
  check(have === want, `artifacts are ${have}; expected ${want}`);
  for (const [name, [min, max]] of Object.entries(sizes)) {
    const n = statSync(join(art, name)).size;
    check(n >= min && n <= max, `${name} has ${n} bytes, expected ${min} to ${max}`);
  }
  check(read('release', 'artifacts', 'example-earth.world').equals(readFileSync(EXAMPLE)), 'the example world is not config/example-earth.world');
  check(JSON.parse(read('release', 'artifacts', 'manifest.json')).version === version, 'manifest.json in the artifacts has another version');

  const asar = asarFiles(readFileSync(join(unpacked, 'resources', 'app.asar')));
  const inside = [...asar.keys()].sort().join(', ');
  check(inside === 'dist-electron/main.cjs, dist-electron/preload.cjs, dist/index.html, package.json', `app.asar holds ${inside}`);
  check(JSON.parse(asar.get('package.json').toString('utf8')).version === version, 'the packaged app has another version');
  // the smoke test ran on the HTML file before the packages were built: the app must hold that very page
  check(asar.get('dist/index.html').equals(read('release', 'artifacts', `demiurg-${version}.html`)), 'the packaged app holds another page than the HTML file');

  // the icon: electron-builder turns electron/icon.png into an .ico and writes its images into the exe as they are
  const png = read('electron', 'icon.png');
  check(png.readUInt32BE(16) >= 256 && png.readUInt32BE(16) === png.readUInt32BE(20), `electron/icon.png is ${png.readUInt32BE(16)} × ${png.readUInt32BE(20)}, wanted a square of 256 or more`);
  const ico = readFileSync(join(build, '.icon-ico', 'icon.ico'));
  const images = Array.from({ length: ico.readUInt16LE(4) }, (_, k) => ico.subarray(ico.readUInt32LE(18 + 16 * k), ico.readUInt32LE(18 + 16 * k) + ico.readUInt32LE(14 + 16 * k)));
  const largest = images.reduce((a, b) => (b.length > a.length ? b : a));
  check(readFileSync(join(unpacked, 'Demiurg.exe')).includes(largest), 'Demiurg.exe does not carry the icon of electron/icon.png');
  check(!read('node_modules', 'electron', 'dist', 'electron.exe').includes(largest), 'the icon test proves nothing: Electron\'s own exe holds the same image');

  // no world besides the example: not as a file, not embedded (a .world is a zip: "PK…" is "UEsDB" in base64)
  const zip = zipNames(readFileSync(join(art, `Demiurg-${version}-win-x64-portable.zip`)));
  const worlds = [...zip, ...listFiles(unpacked)].filter((f) => f.toLowerCase().endsWith('.world'));
  check(!worlds.length, `the packages hold world files: ${worlds.join(', ')}`);
  for (const need of ['Demiurg.exe', 'resources/app.asar', 'LICENSE', 'THIRD-PARTY.md', 'LICENSE.electron.txt', 'LICENSES.chromium.html'])
    check(zip.includes(need), `the portable zip lacks ${need}`);
  for (const left of ['resources/default_app.asar', 'resources/elevate.exe', 'version'])
    check(!zip.includes(left), `the portable zip holds ${left}`);
  const code = new Map([
    ['the HTML file', read('release', 'artifacts', `demiurg-${version}.html`)],
    ['main.js', read('release', 'artifacts', 'main.js')],
    ...[...asar].map(([n, b]) => [`app.asar/${n}`, b]),
  ]);
  const example = readFileSync(EXAMPLE).toString('base64');
  const local = localPaths();
  for (const [name, bytes] of code) {
    const text = bytes.toString('utf8');
    for (const m of text.matchAll(/UEsDB[A-Za-z0-9+/=]{40,}/g)) check(m[0] === example, `${name} embeds a world that is not the example`);
    const lower = text.toLowerCase(), hit = local.find((p) => lower.includes(p));
    check(!hit, `${name} holds a path of this machine (${hit})`);
  }
  for (const name of ['the HTML file', 'main.js'])
    for (const needle of ['three.js authors', 'Arjun Barrett']) check(code.get(name).toString('utf8').includes(needle), `${name} lacks the notice of ${needle}`);
  return Object.keys(sizes).sort();
}

function sums(names) {
  const sha = (f) => createHash('sha256').update(readFileSync(join(art, f))).digest('hex');
  writeFileSync(join(art, 'SHA256SUMS.txt'), names.map((f) => `${sha(f)}  ${f}\n`).join(''));
  for (const line of readFileSync(join(art, 'SHA256SUMS.txt'), 'utf8').trim().split('\n')) {
    const [hash, name] = line.split('  ');
    check(sha(name) === hash, `SHA256SUMS.txt is wrong for ${name}`);
  }
}

function main(argv) {
  const smoke = !argv.includes('--no-smoke');
  const rest = argv.filter((a) => a !== '--no-smoke');
  if (rest.length && !(rest.length === 2 && rest[0] === '--tag')) {
    console.error('usage: release.mjs [--tag x.y.z] [--no-smoke]');
    return 2;
  }
  check(process.platform === 'win32', 'the Windows packages are built on Windows');
  const { version } = wanted();
  const off = stale();
  check(!off.length, `not at version ${version}: ${off.join(', ')} (run npm run -s version:sync)`);
  if (rest.length) check(rest[1] === version, `the tag is "${rest[1]}", the version is ${version} (a tag has no "v")`);
  checkWorkflows();

  rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  mkdirSync(art, { recursive: true });
  const copy = (from, to) => copyFileSync(from, join(art, to));
  run('web app', at('node_modules', 'vite', 'bin', 'vite.js'), ['build', '--logLevel', 'error']);
  copy(at('dist', 'index.html'), `demiurg-${version}.html`);
  // before the packages: this test asserts frame times, and for a while after 280 MB of packages were written the
  // machine is too busy to meet them (two runs of two failed on the fine grid, 2026-12-28)
  if (smoke) run('smoke html', at('scripts', 'smoke.mjs'), ['--file', join(art, `demiurg-${version}.html`)]);
  run('shell', at('scripts', 'build-electron.mjs'));
  run('plugin', at('scripts', 'build-plugin.mjs'));
  run('packages', at('node_modules', 'electron-builder', 'cli.js'), ['--win', '--x64', '--publish', 'never'], { CSC_IDENTITY_AUTO_DISCOVERY: 'false' });

  for (const f of [`Demiurg-Setup-${version}.exe`, `Demiurg-${version}-win-x64-portable.zip`]) copy(join(build, f), f);
  for (const f of ['main.js', 'manifest.json', 'styles.css']) copy(at('dist-plugin', f), f);
  copy(EXAMPLE, 'example-earth.world');
  for (const f of ['LICENSE', 'THIRD-PARTY.md']) copy(at(f), f);
  const names = assertArtifacts(version);
  sums(names);
  console.log(`ok    artifacts   ${names.length} files and SHA256SUMS.txt, version ${version}`);

  if (smoke) run('smoke app', at('scripts', 'app-smoke.mjs'), ['--exe', join(unpacked, 'Demiurg.exe')]);
  for (const f of readdirSync(art).sort()) console.log(`      ${(statSync(join(art, f)).size / MB).toFixed(3).padStart(9)} MB  ${f}`);
  console.log(`RELEASE DRY OK: release/artifacts${smoke ? '' : ' (smoke tests skipped)'}`);
  return 0;
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (e) {
  console.log(`FAIL ${e instanceof Failure ? e.message : (e?.stack ?? String(e))}`);
  process.exit(1);
}
