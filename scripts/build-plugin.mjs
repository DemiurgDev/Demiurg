// build-plugin.mjs: bundles the Obsidian plugin (plugin/main.ts) with esbuild into dist-plugin/main.js (CJS, minified,
// `obsidian` external) and copies plugin/manifest.json and plugin/styles.css next to it. Prints the size and the
// modules main.js requires. Exit 1 on a build error, when main.js requires anything but `obsidian`, or when it is
// MAX_BYTES or larger; exit 2 on wrong usage. Copying into the test vault is scripts/plugin-copy.ts.
//   node scripts/build-plugin.mjs
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scriptBanner } from './lib/notices.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist-plugin');
const MAIN = join(out, 'main.js');
/** Size limit of main.js (milestone M13: under 1.5 MB). */
const MAX_BYTES = 1_500_000;
const ALLOWED = ['obsidian'];

if (process.argv.length > 2) {
  console.error('usage: build-plugin.mjs');
  process.exit(2);
}

let meta;
try {
  const r = await build({
    entryPoints: [join(root, 'plugin/main.ts')],
    outfile: MAIN,
    bundle: true,
    platform: 'browser',
    format: 'cjs',
    target: 'es2022',
    external: ALLOWED,
    minify: true,
    metafile: true,
    legalComments: 'none',
    banner: { js: scriptBanner() },
    logLevel: 'silent',
  });
  for (const w of r.warnings) console.log(`warn ${w.text}`);
  meta = r.metafile;
} catch (e) {
  for (const m of e.errors ?? [{ text: e.message }]) console.error(`${m.location ? `${m.location.file}:${m.location.line}: ` : ''}${m.text}`);
  process.exit(1);
}
mkdirSync(out, { recursive: true });
for (const f of ['manifest.json', 'styles.css']) copyFileSync(join(root, 'plugin', f), join(out, f));

// What main.js requires: the externals esbuild kept, and as a second net every require("…") in the output.
const externals = Object.values(meta.outputs).flatMap((o) => o.imports.filter((i) => i.external).map((i) => i.path));
const text = readFileSync(MAIN, 'utf8');
const required = [...new Set([...externals, ...[...text.matchAll(/\brequire\(\s*["'`]([^"'`]+)["'`]\s*\)/g)].map((m) => m[1])])].sort();
const size = statSync(MAIN).size;
console.log(`built dist-plugin/main.js (${(size / 1000).toFixed(0)} kB of ${MAX_BYTES / 1000} kB; requires: ${required.join(', ') || 'nothing'})`);
const foreign = required.filter((m) => !ALLOWED.includes(m));
if (foreign.length) {
  console.error(`main.js requires ${foreign.join(', ')}; only ${ALLOWED.join(', ')} is allowed`);
  process.exit(1);
}
if (size >= MAX_BYTES) {
  console.error(`main.js is ${size} bytes, the limit is ${MAX_BYTES}`);
  process.exit(1);
}
