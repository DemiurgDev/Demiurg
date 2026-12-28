// version-sync.mjs: the version of package.json is the version of everything. It goes into plugin/manifest.json,
// into manifest.json in the repository root (a copy; Obsidian and BRAT look there) and, with the manifest's
// minAppVersion, into versions.json. A release tag is the bare version, without "v" (Obsidian's rule).
//   node scripts/version-sync.mjs           write the three files
//   node scripts/version-sync.mjs --check   write nothing; exit 1 and name each file that disagrees
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The three files as they should be, by path relative to `root`. */
export function wanted(root = ROOT) {
  const read = (f) => (existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : '{}');
  const { version } = JSON.parse(read('package.json'));
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`package.json: version "${version}" is not x.y.z`);
  const manifest = { ...JSON.parse(read('plugin/manifest.json')), version };
  const versions = { ...JSON.parse(read('versions.json')), [version]: manifest.minAppVersion };
  const json = (v) => JSON.stringify(v, null, 2) + '\n';
  return { version, files: { 'plugin/manifest.json': json(manifest), 'manifest.json': json(manifest), 'versions.json': json(versions) } };
}

/** The files that differ from what they should be. */
export function stale(root = ROOT) {
  const eol = (s) => s.replace(/\r\n/g, '\n');
  return Object.entries(wanted(root).files)
    .filter(([f, text]) => !existsSync(join(root, f)) || eol(readFileSync(join(root, f), 'utf8')) !== text)
    .map(([f]) => f);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.some((a) => a !== '--check')) {
    console.error('usage: version-sync.mjs [--check]');
    process.exit(2);
  }
  const { version, files } = wanted();
  const off = stale();
  if (args.length) {
    if (off.length) console.error(`not at ${version}: ${off.join(', ')} (run node scripts/version-sync.mjs)`);
    else console.log(`versions agree: ${version}`);
    process.exit(off.length ? 1 : 0);
  }
  for (const f of off) writeFileSync(join(ROOT, f), files[f]);
  console.log(off.length ? `wrote ${off.join(', ')} (${version})` : `already at ${version}`);
}
