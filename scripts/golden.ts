// Goldens on the command line: npm run -s golden [-- --update]
// Without options: one fresh model run per preset against tests/golden/<preset>.json, one line each:
//   identical         the regenerated file would be byte-identical
//   within tolerance  values differ by at most one unit of the last stored digit (the test still passes)
//   DIFFERS / missing followed by up to 5 difference lines
// --update rewrites the files. Contract: this is the only code that writes goldens, and only with --update.
// Exit 0 ok, 1 a golden differs or is missing, 2 wrong usage.
import { mkdirSync, writeFileSync } from 'node:fs';
import { GOLDEN_PRESETS, diffGolden, goldenOf, goldenUrl, readGoldenText, serialize, type Golden } from './lib/golden';

const USAGE = 'usage: npm run -s golden [-- --update]';
const MAX_DIFF = 5;

function main(argv: string[]): number {
  if (argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); return 0; }
  const unknown = argv.find((a) => a !== '--update');
  if (unknown) { console.error(`golden: unknown argument ${unknown}\n${USAGE}`); return 2; }
  const update = argv.includes('--update');
  let failed = 0;
  for (const name of GOLDEN_PRESETS) {
    const fresh = goldenOf(name);
    const text = serialize(fresh);
    const old = readGoldenText(name);
    let diffs: string[] = [];
    if (old !== null && old !== text) {
      try { diffs = diffGolden(JSON.parse(old) as Golden, fresh); } catch { diffs = ['file is not valid JSON']; }
    }
    const state = old === null ? 'missing' : old === text ? 'identical' : diffs.length ? 'DIFFERS' : 'within tolerance';
    const detail = diffs.slice(0, MAX_DIFF).map((d) => '  ' + d).concat(diffs.length > MAX_DIFF ? [`  ... ${diffs.length - MAX_DIFF} more`] : []);
    if (update) {
      if (old === text) { console.log(`${name.padEnd(7)} unchanged`); continue; }
      mkdirSync(new URL('.', goldenUrl(name)), { recursive: true });
      writeFileSync(goldenUrl(name), text);
      console.log(`${name.padEnd(7)} written (${(Buffer.byteLength(text) / 1000).toFixed(1)} kB, was ${state === 'DIFFERS' ? 'different' : state})`);
    } else {
      console.log(`${name.padEnd(7)} ${state}`);
      if (state === 'DIFFERS' || state === 'missing') failed++;
    }
    if (detail.length) console.log(detail.join('\n'));
  }
  if (failed) console.log('golden: differs from the stored goldens. Only if that change of model output is intended and decided: npm run -s golden -- --update');
  return failed ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
