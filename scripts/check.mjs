#!/usr/bin/env node
// check.mjs: the one command before "done". Runs typecheck, map, test, build (, smoke, app) as child processes and prints
// ONE line per step; on failure only the useful part of the output (at most 40 lines). No dependencies, no ANSI.
//   node scripts/check.mjs       typecheck, map, test, build
//   --fast                       typecheck, map, test without the slow test files (SLOW_TESTS); for "after every edit"
//   --full                       all six steps incl. smoke (headless browser, needs the build) and app (the Electron
//                                shell through Playwright, scripts/app-smoke.mjs, ~20 s, hidden window, temp dirs only)
//   --only a,b                   only these steps (typecheck,map,test,build,smoke,app), always in the fixed order
//   --keep-going                 continue after a failure (smoke and app are skipped when build fails in the same run)
// build also bundles the Electron shell (scripts/build-electron.mjs -> dist-electron/) and the Obsidian plugin
// (scripts/build-plugin.mjs -> dist-plugin/main.js; its size is printed).
//   --ci                         map: only check docs/CODEMAP.md instead of rewriting it (stale = failure). Without --ci the
//                                map is regenerated on every run; layering violations are a failure either way.
//   --verbose                    pass child output through unfiltered (vitest then with its default reporter)
// Exit 0 = all ok, 1 = a step failed, 2 = wrong usage.
// Tests: vitest runs with a small reporter of its own (REPORTER, written to a temp directory). The built-in
// JSON reporter is not enough: hook errors (beforeAll) and unhandled errors are missing there.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Slow test files, left out only in --fast. Measured one by one (Dec. 2026, incl. ~0.35 s vitest start-up):
//   presets.test.ts 12.9 s (runs every preset through the model), ebm.test.ts 7.2 s (14 model runs of 0.3 to 1.3 s each),
//   golden.test.ts 3.3 s (one full run per preset against tests/golden/, plus three sensitivity runs), timeaxis.test.ts ~4 s (long years and four times the step count),
//   all others under 1 s each (eichung 0.9; insolation, kalibrierung, moons-guest, sim-cli ~0.4 each).
// Whole run: --fast ~2 s, default ~25 s, --full ~110 s (of that smoke ~50 s, app ~35 s). Whoever changes a model in src/model/ runs it without --fast
// (or asks only the goldens: npm run -s golden, ~2 s).
const SLOW_TESTS = ['tests/presets.test.ts', 'tests/ebm.test.ts', 'tests/golden.test.ts', 'tests/stability.test.ts', 'tests/stability-rules.test.ts', 'tests/coupling.test.ts', 'tests/climate2d-earth.test.ts', 'tests/resample-earth.test.ts', 'tests/timeaxis.test.ts'];
const MAX_LINES = 40, MAX_COLS = 300;
const STEPS = ['typecheck', 'map', 'test', 'build', 'smoke', 'app'];
const FLAGS = ['--fast', '--full', '--keep-going', '--ci', '--verbose'];
const USAGE = `usage: check.mjs [--fast|--full] [--only ${STEPS.join(',')}] [--keep-going] [--ci] [--verbose]`;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rootFwd = root.replace(/\\/g, '/') + '/';
const bin = (...p) => join(root, 'node_modules', ...p);
const flags = new Set();

const strip = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '');
const lines = (s) => s.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
const inNM = (l) => /node_modules|node:internal/.test(l);
/** Write an absolute path (also file:///, backslashes) relative to the project root. */
const rel = (p) => {
  const f = p.replace(/^file:\/\/\//, '').replace(/\\/g, '/');
  return f.toLowerCase().startsWith(rootFwd.toLowerCase()) ? f.slice(rootFwd.length) : f;
};
const unroot = (s) => s.split(rootFwd).join('').split(root + '\\').join('');

function run(script, a) {
  const r = spawnSync(process.execPath, [script, ...a], {
    cwd: root, encoding: 'utf8', maxBuffer: 256 << 20,
    stdio: flags.has('--verbose') ? ['ignore', 'inherit', 'inherit'] : ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  });
  const out = [r.stdout, r.stderr, r.error && `spawn failed: ${r.error.message}`].filter(Boolean).join('\n');
  return { code: r.status ?? 1, out: strip(out) };
}

/**
 * The pure-core program may hold only the files that tsconfig.core.json lists and the ES libs up to ES2022. Anything else
 * (lib.dom.d.ts through a `/// <reference lib="dom" />`, an @types package, a file from outside) brings globals back
 * without any type error, so the file list itself is checked. `files` = absolute paths printed by tsc --listFiles.
 */
function coreProgramErrors(files) {
  const CORE = 'tsconfig.core.json';
  if (!files.length) return [`${CORE}: tsc printed no file list, so the pure-core program could not be checked`];
  let cfg;
  try { cfg = JSON.parse(readFileSync(join(root, CORE), 'utf8').replace(/^\s*\/\/.*$/gm, '')); } // comments: whole lines only
  catch (e) { return [`${CORE}: cannot be read as JSON with whole-line comments (${e.message})`]; }
  const listed = (cfg.include ?? []).map((p) => (p.includes('*') || /\.\w+$/.test(p)
    ? new RegExp('^' + p.replace(/[.+^$(){}|[\]\\]/g, '\\$&').replace(/\*\*\//g, '(?:.*/)?').replace(/\*/g, '[^/]*') + '$')
    : new RegExp('^' + p.replace(/[.+^$(){}|[\]\\]/g, '\\$&').replace(/\/$/, '') + '/')));
  const esLib = /(^|\/)lib\.(es5|es(201[5-9]|202[0-2])(\.\w+)*|decorators(\.legacy)?)\.d\.ts$/;
  const out = [];
  for (const f of files) {
    const r = rel(f);
    if (listed.some((re) => re.test(r)) || esLib.test(r)) continue; // a lib of the compiler, wherever it is installed
    out.push(`${CORE}: the pure-core program contains ${r.replace(/^.*node_modules\//, 'node_modules/')}: only the ES2022 libs and the files in "include" belong to it (look for a /// <reference> directive or a changed "lib"/"types")`);
  }
  return out;
}

function typecheck() {
  const tsc = bin('typescript', 'lib', 'tsc.js');
  const all = [], seen = new Set();
  const isErr = (l) => / error TS\d+:/.test(l);
  const isFile = (l) => !isErr(l) && (/^(?:[A-Za-z]:)?[\\/].*\.(?:[cm]?tsx?|json)$/.test(l) || /(^|[\\/])lib\.[\w.]+\.d\.ts$/.test(l)); // --listFiles line
  let code = 0;
  // Five projects: the app (tsconfig.json), the pure core without DOM (tsconfig.core.json), the dev tools (scripts/),
  // the Electron shell (electron/, Node without DOM), the Obsidian plugin with its tests and the obsidian stub (plugin/;
  // kept apart so that Obsidian's global DOM extensions stay out of the app program).
  // An error that only the pure-core project reports gets a label instead of tsc's advice to add the DOM lib.
  for (const extra of [[], ['-p', 'tsconfig.core.json'], ['-p', 'scripts'], ['-p', 'electron'], ['-p', 'plugin']]) {
    const core = extra[1] === 'tsconfig.core.json';
    const r = run(tsc, ['--noEmit', '--pretty', 'false', ...extra, ...(core ? ['--listFiles'] : [])]);
    if (r.code) code = 1;
    const out = lines(r.out);
    if (core) {
      const program = coreProgramErrors(out.filter(isFile));
      if (program.length) code = 1;
      all.push(...program);
    }
    for (const l of core ? out.filter((x) => !isFile(x)) : out) {
      if (seen.has(l)) continue; // the same file can be part of several projects
      seen.add(l);
      all.push(core && isErr(l) ? l.replace(/ Do you need to change your target library\?.*$/, '') + ' [pure core: no DOM, performance is the only host global, no import out of the pure directories; see tsconfig.core.json]' : l);
    }
  }
  const errs = all.filter((l) => isErr(l) || l.startsWith('tsconfig.core.json: '));
  return { code, report: errs.length ? errs : all };
}

function map() {
  // Default: rewrite the map (cheap, deterministic); with --ci only check it. Violations are reported through the exit code.
  const r = run(join(root, 'scripts', 'codemap.mjs'), flags.has('--ci') ? ['--check'] : []);
  return { code: r.code, report: lines(r.out) };
}

// Reporter for vitest (reporter API from v3): writes only the errors as JSON, prints nothing.
const REPORTER = `import { writeFileSync } from 'node:fs';
export default class {
  onTestRunEnd(mods, unhandled) {
    const items = [];
    const add = (title, file, e) => items.push({ title, file, name: e.name, message: e.message, stack: e.stack, stacks: e.stacks });
    for (const m of mods) {
      for (const e of m.errors()) add('(module)', m.moduleId, e);
      for (const s of m.children.allSuites()) for (const e of s.errors()) add(s.fullName + ' (suite)', m.moduleId, e);
      for (const t of m.children.allTests('failed')) {
        const es = t.result().errors;
        for (const e of es && es.length ? es : [{ name: 'Error', message: 'test failed without an error' }]) add(t.fullName, m.moduleId, e);
      }
    }
    for (const e of unhandled) add('(unhandled' + (e.VITEST_TEST_NAME ? ' in ' + e.VITEST_TEST_NAME : '') + ')', e.VITEST_TEST_PATH || '', e);
    writeFileSync(__OUT__, JSON.stringify({ files: mods.length, items }));
  }
}
`;

/** Split stack text into frames (for unhandled errors, which have no ready-made stacks field). */
const stackFrames = (st) => (st || '').split('\n')
  .map((l) => /^\s*at .*?\(?((?:file:\/\/\/)?(?:[A-Za-z]:)?[^:()]+):(\d+):\d+\)?\s*$/.exec(l)).filter(Boolean)
  .map((m) => ({ file: m[1], line: +m[2] }));

/** One error: "test name [innermost project frame < line in the test file]" plus up to 4 lines of message. */
function fmtFailure(it) {
  const mod = rel(it.file || '');
  const frames = (it.stacks?.length ? it.stacks : stackFrames(it.stack))
    .map((s) => ({ file: rel(String(s.file)), line: s.line })).filter((s) => !inNM(s.file));
  const at = (s) => `${s.file}:${s.line}`;
  const own = frames.find((s) => s.file === mod);
  const loc = !frames.length ? mod : own && own !== frames[0] ? `${at(frames[0])} < ${at(own)}` : at(frames[0]);
  const msg = lines(strip(`${it.name || 'Error'}: ${it.message ?? ''}`)).filter((l) => !/^If this is a long-running test/.test(l));
  return [`${it.title}${loc ? ` [${loc}]` : ''}`, ...msg.slice(0, 4).map((l) => '  ' + unroot(l.trim()))];
}

function test() {
  const vitest = bin('vitest', 'vitest.mjs');
  // --exclude instead of a file list: this way the include pattern of vite.config.ts still applies (also subfolders of tests/)
  const ex = flags.has('--fast') ? SLOW_TESTS.flatMap((f) => ['--exclude', f]) : [];
  if (flags.has('--verbose')) return { code: run(vitest, ['run', ...ex]).code, report: [] };
  const tmp = mkdtempSync(join(tmpdir(), 'check-vt-'));
  try {
    const outFile = join(tmp, 'o.json'), repFile = join(tmp, 'reporter.mjs');
    writeFileSync(repFile, REPORTER.replace('__OUT__', () => JSON.stringify(outFile)));
    const r = run(vitest, ['run', `--reporter=${repFile.replace(/\\/g, '/')}`, ...ex]);
    let res = null;
    try { res = JSON.parse(readFileSync(outFile, 'utf8')); } catch { /* the reporter did not run: raw output below */ }
    const report = (res?.items ?? []).flatMap(fmtFailure);
    if (r.code && !report.length) {
      report.push(...lines(r.out).filter((l) => !(/^\s+at /.test(l) && inNM(l))).map(unroot).slice(-MAX_LINES));
      if (!report.length) report.push(res?.files === 0 ? 'no test files found' : `vitest exit ${r.code} without details (rerun: --only test --verbose)`);
    }
    return { code: r.code, report };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

function build() {
  const r = run(bin('vite', 'bin', 'vite.js'), ['build']);
  if (!r.code) {
    const e = run(join(root, 'scripts', 'build-electron.mjs'), []);
    if (e.code) return { code: 1, report: lines(e.out).map(unroot) };
    const p = run(join(root, 'scripts', 'build-plugin.mjs'), []);
    return p.code ? { code: 1, report: lines(p.out).map(unroot) } : { code: 0, report: [], note: lines(p.out).filter((l) => l.startsWith('built ')) };
  }
  // Rolldown reports "[CODE] message", below it a frame with "[ file:line:column ]" or follow-up lines ("Caused by:").
  // This becomes "file:line:column: [CODE] message" per error; without such heads the output stays, minus progress
  // lines, stack and frames (configuration errors, plugin errors).
  const noise = /^\s*(vite v\S+ building|transforming|rendering chunks|computing gzip|✓ |✗ Build failed|error during build:|errors: \[Getter\/Setter\]|[{}]\s*$|Build failed with \d+ errors?:)/;
  const body = lines(r.out).filter((x) => !/^\s+at /.test(x) && !noise.test(x) && /[A-Za-z0-9]/.test(x)).map(unroot);
  const head = /^\s*(\[[A-Za-z_][\w:.-]*\] .+)$/, frame = /[│╭╰╯┬]|──/;
  const rep = [];
  for (let k = 0; k < body.length; k++) {
    const m = head.exec(body[k]);
    if (!m) continue;
    let loc = '';
    const more = [];
    for (let n = k + 1; n < body.length && !head.test(body[n]); n++) {
      if (!frame.test(body[n])) more.push('  ' + body[n].trim());
      else loc ||= /\[ (.+?:\d+:\d+) \]/.exec(body[n])?.[1] ?? '';
    }
    rep.push((loc ? rel(loc) + ': ' : '') + m[1], ...more.slice(0, 3));
  }
  return { code: r.code, report: rep.length ? rep : body };
}

function smoke() {
  if (!existsSync(join(root, 'dist', 'index.html'))) return { code: 1, report: ['dist/index.html missing: run build first'] };
  const r = run(join(root, 'scripts', 'smoke.mjs'), []);
  // show warnings (stale build with "--only smoke") on success too, otherwise "ok" would be misleading
  return { code: r.code, report: lines(r.out), note: lines(r.out).filter((l) => /^warn /.test(l)) };
}

function app() {
  const r = run(join(root, 'scripts', 'app-smoke.mjs'), []);
  return { code: r.code, report: lines(r.out).map(unroot) };
}

function show(rep) {
  const l = (rep.length ? rep : ['(no output)']).map((x) => (x.length > MAX_COLS ? x.slice(0, MAX_COLS - 3) + '...' : x));
  console.log(l.slice(0, MAX_LINES).join('\n') + (l.length > MAX_LINES ? `\n... ${l.length - MAX_LINES} more lines` : ''));
}

function main() {
  const argv = process.argv.slice(2);
  let only = null, err = '';
  for (let i = 0; i < argv.length && !err; i++) {
    const [name, inline] = argv[i].split(/=(.*)/s);
    if (argv[i] === '--help' || argv[i] === '-h') { console.log(USAGE); return 0; }
    if (name === '--only') {
      const v = inline ?? argv[++i] ?? '';
      const list = v.split(',').filter(Boolean);
      const unknown = list.find((s) => !STEPS.includes(s));
      if (!list.length || v.startsWith('-')) err = '--only needs a step list';
      else if (unknown) err = `unknown step "${unknown}"`;
      else only = [...(only || []), ...list];
    } else if (FLAGS.includes(argv[i])) flags.add(argv[i]);
    else err = `unknown argument "${argv[i]}"`;
  }
  if (!err && flags.has('--fast') && flags.has('--full')) err = '--fast and --full exclude each other';
  if (err) { console.error(`check: ${err}\n${USAGE}`); return 2; }
  if (!only) only = flags.has('--full') ? STEPS : flags.has('--fast') ? STEPS.slice(0, 3) : STEPS.slice(0, 4);

  const impl = { typecheck, map, test, build, smoke, app };
  const t0 = Date.now();
  const failed = [];
  let ran = 0;
  for (const name of STEPS.filter((s) => only.includes(s))) {
    if ((name === 'smoke' || name === 'app') && failed.includes('build')) { console.log(`skip  ${name.padEnd(9)} build failed`); continue; }
    const t = Date.now();
    const res = impl[name]();
    ran++;
    console.log(`${res.code ? 'FAIL ' : 'ok   '} ${name.padEnd(9)} ${((Date.now() - t) / 1000).toFixed(1)}s`);
    if (!res.code && res.note?.length) show(res.note);
    if (res.code) {
      failed.push(name);
      if (!flags.has('--verbose')) show(res.report);
      if (!flags.has('--keep-going')) break;
    }
  }
  if (failed.length) { console.log(`CHECK FAILED: ${failed.join(',')}`); return 1; }
  console.log(`CHECK OK (${ran} step${ran === 1 ? '' : 's'}, ${Math.round((Date.now() - t0) / 1000)}s)`);
  return 0;
}

// exitCode instead of process.exit(): this way no line is lost when the output is redirected (pipe)
process.exitCode = main();
