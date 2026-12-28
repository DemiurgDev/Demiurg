// build-electron.mjs: bundles the desktop shell (electron/main.ts, electron/preload.ts) with esbuild into
// dist-electron/main.cjs and dist-electron/preload.cjs (CJS, Node target, `electron` external). The renderer is the
// Vite build in dist/index.html, which main.cjs loads from ../dist. Exit 1 on a build error, 2 on wrong usage.
//   node scripts/build-electron.mjs            bundle
//   node scripts/build-electron.mjs --check    exit 1 when the bundles are missing or older than an electron/ or src/io source
// esbuild comes in through tsx; npm has not approved its install script, which only fetches the binary that is already there.
import { build } from 'esbuild';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist-electron');
const OUTS = ['main.cjs', 'preload.cjs'].map((f) => join(out, f));
const argv = process.argv.slice(2);

if (argv.some((a) => a !== '--check')) {
  console.error('usage: build-electron.mjs [--check]');
  process.exit(2);
}

if (argv.includes('--check')) {
  const srcs = ['electron', 'src/io'].flatMap((d) => readdirSync(join(root, d)).filter((f) => f.endsWith('.ts')).map((f) => join(root, d, f)));
  const newest = Math.max(...srcs.map((f) => statSync(f).mtimeMs));
  const stale = OUTS.filter((f) => !existsSync(f) || statSync(f).mtimeMs < newest);
  if (stale.length) {
    console.error(`stale or missing: ${stale.map((f) => f.slice(root.length + 1)).join(', ')} (run node scripts/build-electron.mjs)`);
    process.exit(1);
  }
  console.log('electron bundles current');
  process.exit(0);
}

try {
  const r = await build({
    entryPoints: { main: join(root, 'electron/main.ts'), preload: join(root, 'electron/preload.ts') },
    outdir: out,
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    sourcemap: 'linked',
    logLevel: 'silent',
  });
  for (const w of r.warnings) console.log(`warn ${w.text}`);
  console.log(`built ${OUTS.map((f) => f.slice(root.length + 1)).join(', ')}`);
} catch (e) {
  for (const m of e.errors ?? [{ text: e.message }]) console.error(`${m.location ? `${m.location.file}:${m.location.line}: ` : ''}${m.text}`);
  process.exit(1);
}
