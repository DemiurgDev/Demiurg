#!/usr/bin/env node
// i18n check: every t('literal') in the migrated files must have an English entry in src/i18n/en.ts, and they
// must hold no user-visible literal outside t() (scripts/lib/unwrapped.mjs).
//   node scripts/i18n-check.mjs [--verbose]
// Exit 0 ok, 1 problems found, 2 wrong usage. Output: one line per problem, then a summary line.
// Migrated are all .ts files under src/ui, src/editor, src/three and plugin (new files count at once) and
// src/main.ts. Checked per file: t() with a string literal (or a template without ${}) is looked up in EN; a
// missing entry, an empty entry, or a different set of {param} placeholders is a problem. A t() call whose first
// argument is not a literal (for example t(cp.name)) cannot be checked and is only counted: tests cover those
// keys (tests/model-text.test.ts). The missing-entry scan masks nothing, it only reads t( calls, so a t( inside a
// comment or a string would count as a call (keep such text out of these files).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findUnwrapped } from './lib/unwrapped.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.ts') && !e.name.endsWith('.d.ts') ? [`${dir}/${e.name}`] : []);
export const MIGRATED = [...['src/ui', 'src/editor', 'src/three', 'plugin'].flatMap(walk), 'src/main.ts'];

const args = process.argv.slice(2);
for (const a of args) if (a !== '--verbose') { console.log(`unknown option ${a} (usage: i18n-check.mjs [--verbose])`); process.exit(2); }
const verbose = args.includes('--verbose');

const { EN } = await import(pathToFileURL(path.join(ROOT, 'src/i18n/en.ts')).href);

const ESC = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '`': '`' };
/** Reads a string literal starting at src[i] (quote char); returns { value, end } or null for templates with ${}. */
function readLiteral(src, i) {
  const q = src[i];
  let out = '';
  for (let j = i + 1; j < src.length; j++) {
    const c = src[j];
    if (c === '\\') { const n = src[++j]; out += ESC[n] ?? n; continue; }
    if (c === q) return { value: out, end: j + 1 };
    if (q === '`' && c === '$' && src[j + 1] === '{') return null;
    if (c === '\n' && q !== '`') return null;
    out += c;
  }
  return null;
}
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

const problems = [];
let calls = 0, dynamic = 0;
for (const rel of MIGRATED) {
  const abs = path.join(ROOT, rel);
  const src = fs.readFileSync(abs, 'utf8').replace(/\r\n?/g, '\n');
  const lineOf = (pos) => src.slice(0, pos).split('\n').length;
  for (const m of src.matchAll(/(?<![\w$.])t\(\s*/g)) {
    calls++;
    const at = m.index + m[0].length;
    const lit = /['"`]/.test(src[at]) ? readLiteral(src, at) : null;
    if (!lit) { dynamic++; if (verbose) console.log(`${rel}:${lineOf(m.index)} dynamic t() argument, not checked`); continue; }
    const en = EN[lit.value];
    const where = `${rel}:${lineOf(m.index)}`;
    if (en === undefined) problems.push(`${where} missing English entry for "${lit.value}"`);
    else if (!en.trim()) problems.push(`${where} empty English entry for "${lit.value}"`);
    else if (placeholders(en) !== placeholders(lit.value)) problems.push(`${where} placeholders differ between German and English for "${lit.value}"`);
  }
}
let unwrapped = 0;
for (const rel of MIGRATED) {
  for (const u of findUnwrapped(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) {
    unwrapped++;
    problems.push(`${rel}:${u.line} unwrapped literal ${JSON.stringify(u.text.slice(0, 80))}`);
  }
}
for (const p of problems) console.log(p);
const summary = `${MIGRATED.length} files, ${calls} t() calls (${dynamic} dynamic), ${problems.length} problem${problems.length === 1 ? '' : 's'}`;
console.log(problems.length ? `I18N FAILED: ${summary}` : `I18N OK: ${summary}, 0 missing entries, ${unwrapped} unwrapped literals`);
process.exit(problems.length ? 1 : 0);
