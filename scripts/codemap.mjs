#!/usr/bin/env node
// Codemap: generates docs/CODEMAP.md, a compact map of src/ (purpose, internal imports, exports with signature)
// and checks the layering rules. No dependencies, deterministic (no timestamps, LF).
//   node scripts/codemap.mjs               rewrite the map, print one line (plus "violation: file:line imports target"; then exit 1)
//                                          Violations, each "file:line ...": an import against the rule table (RULES below, mirrors the
//                                          module table in docs/ARCHITECTURE.md), a directory without a rule, an import the scanner cannot
//                                          check (computed import(), unbalanced brackets), and in pure directories a DOM global or a way
//                                          around the pure-core typecheck (see PURE_ESCAPES).
//                                          Scanned trees: src/, plus plugin/ and electron/ once they exist; files: SRC_EXT.
//   node scripts/codemap.mjs --check       do not write; exit 1 on a violation (one line each) or a missing/stale map, else "codemap ok"
//   node scripts/codemap.mjs --stdout      whole map to stdout
//   node scripts/codemap.mjs <part> [...]  only the entries of files whose path contains one of the parts (stdout; no match: exit 1)
// Unknown option: exit 2.
// Scanner: lightweight character scanner (comments/strings/templates/regex masked, bracket matching), not a compiler.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = 'docs/CODEMAP.md';
const SIG_MAX = 120, DOC_MAX = 80, PURPOSE_MAX = 140;
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const rd = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n');
const walk = (rel, exts) => {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return [];
  const out = [];
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const r = rel + '/' + e.name;
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'dist') out.push(...walk(r, exts)); }
    else if (exts.some((x) => e.name.endsWith(x))) out.push(r);
  }
  return out.sort(cmp);
};

// ---- Masking: noc = without comments, m = also without string/template/regex contents (same length) ----
function mask(s) {
  const n = s.length, noc = s.split(''), m = s.split(''), comments = [];
  const blank = (a, i, j) => { for (let k = i; k < j; k++) if (a[k] !== '\n') a[k] = ' '; };
  const skipStr = (i, q) => { let j = i + 1; while (j < n && s[j] !== q && s[j] !== '\n') j += s[j] === '\\' ? 2 : 1; return Math.min(j + 1, n); };
  const skipTpl = (i) => {
    let j = i + 1;
    while (j < n && s[j] !== '`') {
      if (s[j] === '\\') j += 2;
      else if (s[j] === '$' && s[j + 1] === '{') {
        let d = 1; j += 2;
        while (j < n && d) { const c = s[j]; if (c === '`') j = skipTpl(j) - 1; else if (c === '"' || c === "'") j = skipStr(j, c) - 1; else if (c === '{') d++; else if (c === '}') d--; j++; }
      } else j++;
    }
    return Math.min(j + 1, n);
  };
  const regexOk = (i) => {
    let k = i - 1;
    while (k >= 0 && /\s/.test(m[k])) k--;
    if (k < 0 || /[(,=:[!&|?{};+\-*%<>~^]/.test(m[k])) return true; // '>' because of "x => /re/"
    if (m[k] === ')') { // "if (x) /re/.test(s)": after the condition of if/while/for a slash starts a regex, after any other ')' it divides
      let j = k;
      for (let d = 0; j >= 0; j--) { if (m[j] === ')') d++; else if (m[j] === '(' && --d === 0) break; }
      for (j--; j >= 0 && /\s/.test(m[j]);) j--;
      return /(^|[^\w$.])(if|while|for|with)$/.test(m.slice(Math.max(0, j - 6), j + 1).join(''));
    }
    return /\b(return|typeof|case|of|in|delete|void|throw|else|do)$/.test(m.slice(Math.max(0, k - 8), k + 1).join(''));
  };
  const skipRegex = (i) => {
    let j = i + 1, cls = false;
    while (j < n && s[j] !== '\n') { const c = s[j]; if (c === '\\') j++; else if (c === '[') cls = true; else if (c === ']') cls = false; else if (c === '/' && !cls) break; j++; }
    return s[j] === '/' ? j + 1 : -1;
  };
  let i = 0;
  while (i < n) {
    const c = s[i], d = s[i + 1];
    if (c === '/' && (d === '/' || d === '*')) {
      let j = d === '/' ? s.indexOf('\n', i) : s.indexOf('*/', i + 2);
      j = j < 0 ? n : d === '/' ? j : j + 2;
      const own = /^[ \t]*$/.test(s.slice(s.lastIndexOf('\n', i - 1) + 1, i)); // stands at the start of a line, not after code
      comments.push({ s: i, e: j, t: s.slice(i, j), own }); blank(noc, i, j); blank(m, i, j); i = j;
    } else if (c === '"' || c === "'") { const j = skipStr(i, c); blank(m, i + 1, j - 1); i = j; }
    else if (c === '`') { const j = skipTpl(i); blank(m, i + 1, j - 1); i = j; }
    else if (c === '/' && regexOk(i)) { const j = skipRegex(i); if (j < 0) i++; else { blank(m, i + 1, j - 1); i = j; } }
    else i++;
  }
  const mm = m.join(''), dep = new Int32Array(n + 1);
  let d = 0, open0 = -1, badAt = -1; // badAt: first closing bracket too many, else the outermost bracket that never closes
  for (let k = 0; k < n; k++) {
    dep[k] = d; const c = mm[k];
    if (c === '(' || c === '{' || c === '[') { if (!d) open0 = k; d++; }
    else if (c === ')' || c === '}' || c === ']') { if (--d < 0 && badAt < 0) badAt = k; }
  }
  if (d > 0 && badAt < 0) badAt = open0;
  // bad: brackets do not balance, scanner unreliable (a violation, see violations())
  return { m: mm, noc: noc.join(''), comments, dep, bad: badAt >= 0, badLine: badAt < 0 ? 0 : s.slice(0, badAt).split('\n').length };
}

// ---- Comment helpers ----
const clean = (t) => t.split('\n').map((l) => l.replace(/^\s*(\/\*\*?|\/\/+|\*\/?|\*)\s?/, '').replace(/\*\/\s*$/, '').trim()).join('\n');
const sentences = (t) => t.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=[A-ZÄÖÜ])/);
const adjacent = (m, a, b) => /^\s*$/.test(m.slice(a, b)) && (m.slice(a, b).match(/\n/g) || []).length <= 1;
function chainBefore(sc, idx) { // contiguous comment on lines of its own directly before idx (not the file header)
  let k = sc.comments.findLastIndex((c) => c.e <= idx);
  if (k < 0 || !sc.comments[k].own || sc.comments[k].e === sc.pEnd || !adjacent(sc.m, sc.comments[k].e, idx)) return '';
  const parts = [clean(sc.comments[k].t)];
  while (k > 0 && sc.comments[k - 1].own && adjacent(sc.m, sc.comments[k - 1].e, sc.comments[k].s)) parts.unshift(clean(sc.comments[--k].t));
  return parts.join('\n');
}
function purposeOf(sc) { // sets sc.pEnd = end of the file header comment
  const c0 = sc.comments[0];
  if (!c0 || !c0.own || !/^(\s|import\b[^;]*;)*$/.test(sc.m.slice(0, c0.s))) return '';
  let k = 0;
  while (k + 1 < sc.comments.length && sc.comments[k + 1].own && adjacent(sc.m, sc.comments[k].e, sc.comments[k + 1].s)) k++;
  const rest = sc.m.slice(sc.comments[k].e), top = !sc.m.slice(0, c0.s).trim() && !c0.t.startsWith('/**'); // //-block at the very top = file header
  if (!top && rest.trim() && !/^\s*\n\s*\n/.test(rest) && !/^\s*import\b/.test(rest)) return ''; // doc comment of an export
  sc.pEnd = sc.comments[k].e;
  const para = clean(sc.comments.slice(0, k + 1).map((c) => c.t).join('\n')).split(/\n\s*\n/)[0];
  const ss = sentences(para);
  let out = ss[0] || '';
  if (ss[1] && out.length + ss[1].length + 1 <= PURPOSE_MAX) out += ' ' + ss[1];
  return out.length > PURPOSE_MAX ? out.slice(0, PURPOSE_MAX - 1) + '…' : out;
}

// ---- Declaration parser ----
const tidy = (s) => s.replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').replace(/,\s*\)/g, ')').replace(/\s+,/g, ',').trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
function parseFile(rel, src) {
  const sc = mask(src), { m, noc, dep } = sc, n = m.length, purpose = purposeOf(sc);
  const ws = (p) => { while (p < n && /\s/.test(m[p])) p++; return p; };
  const at = (re, p) => { re.lastIndex = p; return re.exec(m); };
  const close = (open) => { const d = dep[open]; for (let j = open + 1; j < n; j++) if (dep[j] === d + 1 && ')}]'.includes(m[j])) return j; return -1; };
  const isOpen = (c) => '([{<'.includes(c);
  const isClose = (k) => ')]}'.includes(m[k]) || (m[k] === '>' && m[k - 1] !== '=');
  const angle = (p) => { // p points at '<' -> index after the matching '>'
    for (let j = p, d = 0; j < n; j++) { if (m[j] === '<') d++; else if (m[j] === '>' && m[j - 1] !== '=' && --d === 0) return j + 1; }
    return p;
  };
  const litBrace = (k) => { let q = k - 1; while (q >= 0 && /\s/.test(m[q])) q--; return q >= 0 && (/[:|&<,(?]/.test(m[q]) || (m[q] === '>' && m[q - 1] === '=')); };
  const retType = (p, arrow) => { // p after ')' -> { text, end, arrow }
    p = ws(p);
    if (m[p] === '=' && m[p + 1] === '>') return { text: '', arrow: true };
    if (m[p] !== ':') return { text: '', arrow: false };
    let d = 0, k = p + 1;
    for (; k < n; k++) {
      const c = m[k];
      if (arrow && !d && c === '=' && m[k + 1] === '>') return { text: noc.slice(p + 1, k), arrow: true };
      if (!d && ((c === '{' && !litBrace(k)) || c === ';')) break;
      if (isOpen(c)) d++; else if (isClose(k)) d--;
    }
    return { text: noc.slice(p + 1, k), arrow: false };
  };
  const fnSig = (name, p, arrow) => { // p after the name or 'function'; null if not a function head
    p = ws(p);
    let gen = '';
    if (m[p] === '<') { const e = angle(p); gen = noc.slice(p, e); p = ws(e); }
    if (m[p] !== '(') return null;
    const cl = close(p), r = retType(cl + 1, arrow), rt = r.text.trim();
    if (arrow && !r.arrow) return null;
    const full = tidy(`${name}${gen}(${noc.slice(p + 1, cl)})${rt ? ': ' + rt : ''}`);
    if (full.length <= SIG_MAX) return full;
    // too long: shorten the parameters at a comma boundary, keep the return type
    const tail = cut(tidy(`)${rt ? ': ' + rt : ''}`), 48);
    let head = tidy(`${name}${gen}(${noc.slice(p + 1, cl)}`).slice(0, SIG_MAX - tail.length - 1);
    const c = head.lastIndexOf(', ');
    if (c > name.length) head = head.slice(0, c + 2);
    return head + '…' + tail;
  };
  const bodyOpen = (p) => { for (let k = p, d = 0; k < n; k++) { if (m[k] === '<') d++; else if (m[k] === '>' && m[k - 1] !== '=') d--; else if (m[k] === '{' && !d) return k; } return -1; };
  const classMethods = (open) => {
    const cl = close(open), out = [], re = /^[ \t]*((?:(?:public|private|protected|static|async|override|abstract|readonly|get|set)\s+)*)\*?\s*(#?[\w$]+)\s*(?:<[^()\n]*>)?\s*\(/gm;
    for (const mt of m.slice(open + 1, cl).matchAll(re)) { // m, not noc: text in strings/templates does not count
      const abs = open + 1 + mt.index + mt[0].search(/\S/);
      if (dep[abs] !== dep[open] + 1 || /private|protected/.test(mt[1]) || mt[2][0] === '#' || mt[2] === 'constructor' || /^(if|for|while|switch|catch|return)$/.test(mt[2])) continue;
      const acc = /\b(get|set)\s/.exec(mt[1]), st = /static/.test(mt[1]) ? 'static ' : '';
      if (acc && acc[1] === 'set' && out.includes(`${st}get ${mt[2]}`)) continue; // getter/setter pair only once
      const nm = st + (acc ? acc[1] + ' ' : '') + mt[2];
      if (!out.includes(nm)) out.push(nm);
    }
    return out;
  };
  const localClass = (name) => { // public methods of a non-exported class of this file (for export const x = new Name())
    const c = new RegExp(`^[ \\t]*(?:abstract\\s+)?class\\s+${name.replace(/\$/g, '\\$')}\\b`, 'm').exec(m);
    const o = c && dep[c.index + c[0].search(/\S/)] === 0 ? bodyOpen(c.index + c[0].length) : -1;
    return o < 0 ? [] : classMethods(o);
  };
  const countFields = (open) => { // members separated by line/;/, at depth 1
    const cl = close(open); let d = 0, has = false, cnt = 0, last = '';
    const brk = () => { if (has) cnt++; has = false; };
    for (let k = open + 1; k < cl; k++) {
      const c = m[k];
      if (isOpen(c)) d++; else if (isClose(k)) d--;
      if (/\s/.test(c) && c !== '\n') continue;
      if (d > 0) { has = true; last = c; continue; }
      if (c === ';' || c === ',') brk();
      else if (c === '\n') { const nx = m.slice(k + 1).match(/\S/); if (has && !/[:|&,(<=]/.test(last) && !(nx && /[|&]/.test(nx[0]))) brk(); }
      else { has = true; last = c; }
    }
    brk(); return cnt;
  };

  // Imports are found at any bracket depth: the layering check must not depend on the scanner's bracket count (sc.bad).
  const imports = [], exps = [], unchecked = [], seenQ = new Set();
  const lineOf = (i) => src.slice(0, i).split('\n').length;
  const addImp = (q, typeOnly = false) => { // q = index of the opening quote; typeOnly: "import type" / "export type ... from"
    if (seenQ.has(q)) return;
    seenQ.add(q);
    imports.push({ spec: src.slice(q + 1, m.indexOf(m[q], q + 1)), line: lineOf(q), typeOnly });
  };
  const fromSpec = (q, typeOnly) => { const f = at(/\s*from\s*(['"])/y, q); if (!f) return ''; const qq = f.index + f[0].length - 1; addImp(qq, typeOnly); return src.slice(qq + 1, m.indexOf(m[qq], qq + 1)); };
  // import('x'), require('x'): a literal specifier is an import, anything else cannot be checked (a violation)
  for (const mt of m.matchAll(/(?<![\w$.])(import|require)\s*\(\s*(['"])?/g)) {
    if (/\bfunction\s*\*?\s*$/.test(m.slice(Math.max(0, mt.index - 16), mt.index))) continue; // a function that is called require
    if (mt[2]) addImp(mt.index + mt[0].length - 1); else unchecked.push({ what: `computed ${mt[1]}()`, line: lineOf(mt.index) });
  }
  // import.meta.glob('../x/*.ts') (Vite): every pattern is an import of that directory
  for (const mt of m.matchAll(/\bimport\s*\.\s*meta\s*\.\s*glob\w*\s*(?:<[^()]*>)?\s*\(/g)) {
    const end = m.indexOf(')', mt.index + mt[0].length), arg = [mt.index + mt[0].length, end < 0 ? n : end];
    if (m.slice(...arg).includes('`')) unchecked.push({ what: 'import.meta.glob() with a template literal', line: lineOf(mt.index) });
    for (let q = arg[0]; q < arg[1]; q++) if (m[q] === '"' || m[q] === "'") { addImp(q); q = m.indexOf(m[q], q + 1); if (q < 0) break; }
  }
  for (const mt of m.matchAll(/\b(export|import)\b/g)) {
    const idx = mt.index, kw = mt[1];
    if (m[idx - 1] === '.' || /^\s*[(.]/.test(m.slice(idx + kw.length, idx + kw.length + 3))) continue;
    if (kw === 'import') { // "import type X", "import type { X }", "import type * as X"; not "import type from" (a default import named type)
      const f = at(/\s*(?:[^;'"]*?\bfrom\s*)?(['"])/y, idx + 6);
      if (f) addImp(f.index + f[0].length - 1, /^\s*type\s+(?!from\s*['"])[\w$*{]/.test(m.slice(idx + 6, f.index + f[0].length)));
      continue;
    }
    if (dep[idx] !== 0) { // not top level for the scanner: no map entry, but "export ... from" still counts as an import
      const f = at(/\s*(type\s+)?(?:\*\s*(?:as\s+[\w$]+\s*)?|\{[^{}]*\}\s*)from\s*(['"])/y, idx + 6);
      if (f) addImp(f.index + f[0].length - 1, !!f[1]);
      continue;
    }
    const doc = chainBefore(sc, idx); let p = ws(idx + 6), x, dflt = '';
    if ((x = at(/(type\s+)?\*\s*(?:as\s+([\w$]+)\s*)?/y, p))) { exps.push({ k: 'reexport', names: x[2] ? ['* as ' + x[2]] : null, from: fromSpec(p + x[0].length, !!x[1]) || '?' }); continue; }
    if ((x = at(/(type\s+)?\{/y, p))) {
      const op = p + x[0].length - 1, cl = close(op), from = fromSpec(cl + 1, !!x[1]);
      const names = noc.slice(op + 1, cl).split(',').map((t) => t.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()).filter(Boolean);
      exps.push({ k: from ? 'reexport' : x[1] ? 'type' : 'export', names, from }); continue;
    }
    if ((x = at(/default\b/y, p))) { p = ws(p + 7); dflt = 'default '; }
    while ((x = at(/(declare|abstract|async)\s/y, p))) p = ws(p + x[0].length);
    if ((x = at(/function\b\s*\*?\s*([\w$]*)/y, p))) { const nm = x[1] || 'default'; exps.push({ k: 'fn', sig: (x[1] ? dflt : '') + (fnSig(nm, p + x[0].length) || nm), doc }); }
    else if ((x = at(/class\b\s*([\w$]*)/y, p))) { const o = bodyOpen(p + x[0].length); exps.push({ k: 'cls', name: (dflt + x[1]).trim(), methods: o < 0 ? [] : classMethods(o), doc }); }
    else if ((x = at(/interface\s+([\w$]+)/y, p))) { const o = bodyOpen(p + x[0].length); exps.push({ k: 'iface', name: x[1], fields: o < 0 ? 0 : countFields(o) }); }
    else if ((x = at(/type\s+([\w$]+)/y, p))) exps.push({ k: 'type', name: x[1] });
    else if ((x = at(/(?:const\s+)?enum\s+([\w$]+)/y, p))) exps.push({ k: 'enum', name: x[1] });
    else if ((x = at(/(?:namespace|module)\s+([\w$.]+)/y, p))) exps.push({ k: 'type', name: x[1] });
    else if ((x = at(/(?:const|let|var)\s+([\w$]+)/y, p))) {
      let q = ws(p + x[0].length), sig = null, inst = null;
      if (m[q] === ':') { // skip the type annotation up to the '=' of the assignment
        for (let d = 0; ++q < n;) { const c = m[q]; if (isOpen(c)) d++; else if (isClose(q)) d--; else if (c === '=' && !d && m[q + 1] !== '>') break; }
      }
      if (m[q] === '=') {
        q = ws(q + 1); let y;
        if ((y = at(/(?:async\s+)?function\b\s*\*?\s*[\w$]*/y, q))) sig = fnSig(x[1], q + y[0].length);
        else if ((y = at(/(?:async\s+)?([\w$]+)\s*=>/y, q))) sig = cut(`${x[1]}(${y[1]})`, SIG_MAX);
        else if ((y = at(/new\s+([\w$]+)/y, q))) inst = { k: 'inst', name: x[1], cls: y[1], methods: localClass(y[1]) };
        else { y = at(/(?:async\s+)?/y, q); sig = fnSig(x[1], q + y[0].length, true); }
      }
      exps.push(sig ? { k: 'fn', sig, doc } : inst && inst.methods.length ? inst : { k: 'const', name: x[1] });
    } else if ((x = at(/(?:const|let|var)\s*([{[])/y, p))) { // destructuring: export const { a, b: c } = ...
      const op = p + x[0].length - 1, cl = close(op);
      exps.push({ k: 'const', names: noc.slice(op + 1, cl < 0 ? op + 1 : cl).split(',').map((t) => t.split('=')[0].split(':').pop().replace('...', '').trim()).filter(Boolean) });
    } else { const e = m.slice(p).search(/[;\n]/); exps.push({ k: 'default', name: cut(tidy(noc.slice(p, e < 0 ? n : p + e)), 30) }); }
  }
  imports.sort((a, b) => a.line - b.line);
  return {
    rel, lines: src.split('\n').length - (src.endsWith('\n') ? 1 : 0), purpose, imports, exps, unchecked, bad: sc.bad, badLine: sc.badLine,
    pure: RULES[layerOf(rel)]?.pure ? pureUses(rel, sc) : [],
  };
}

// ---- Layering ----
// The rule table mirrors the module table in docs/ARCHITECTURE.md. A layer is src/<dir> or a top-level tree (plugin, electron).
// Per layer: src = importable src layers, pkg = importable packages ('*' = any), other = importable files outside src,
// own = files of the same top-level tree, typeOnly = src layers reachable with "import type" only (contracts),
// files = single src files importable outside the src layers (leaf files without imports of their own beyond their layer),
// pure = no DOM globals and no way around the pure-core typecheck. root = files directly under src/ (the app entry src/main.ts).
// Every scanned file needs a rule: a src directory that is missing here is a violation, so a new directory is a decision.
const ROOTS = ['src', 'plugin', 'electron']; // scanned trees, in map order; missing ones are skipped
const SRC_EXT = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']; // scanned file types
const PURE = ['model', 'world', 'map', 'climate2d'];
const APP = ['ui', 'three', 'editor', 'io', 'i18n'];
const rule = (src, pkg, extra = {}) => ({ src, pkg, ...extra });
const appRule = (own = []) => rule([...PURE, 'presets', 'worker', 'globe', ...APP, ...own], '*', { other: /^(?!plugin\/|electron\/)/, otherText: 'files outside src except plugin/, electron/' });
const RULES = {
  model: rule(['model'], [], { pure: true, other: /^config\/.*\.json$/, otherText: 'config/*.json' }),
  world: rule(PURE, ['fflate'], { pure: true }), // fflate: the world container (docs/ARCHITECTURE.md, "World file"); its types are listed in tsconfig.core.json
  map: rule(PURE, [], { pure: true }),
  climate2d: rule(PURE, [], { pure: true }),
  presets: rule([...PURE, 'presets'], []), // named parameter sets (demo worlds): data builders, no packages
  worker: rule([...PURE, 'worker'], []),
  globe: rule([...PURE, 'globe'], ['three']),
  ...Object.fromEntries(APP.map((l) => [l, appRule()])),
  root: appRule(['root']),
  electron: rule([], '*', { own: true, typeOnly: ['io'] }),
  // plugin: also the colour scales and the i18n core, two leaf modules of the app (owner decision 2026-12-21, M13)
  plugin: rule([...PURE, 'globe'], ['obsidian'], { own: true, files: /^src\/(?:ui\/colors|i18n\/t|i18n\/en)\.ts$/, filesText: 'src/ui/colors.ts, src/i18n/t.ts, src/i18n/en.ts' }),
};
const layerOf = (rel) => { const p = rel.split('/'); return p[0] !== 'src' ? p[0] : p.length > 2 ? p[1] : 'root'; };
const pkgOf = (spec) => spec.split('/').slice(0, spec[0] === '@' ? 2 : 1).join('/'); // three/addons/x -> three, @a/b/c -> @a/b
// Browser globals that pure directories must not name as a bare identifier, also not for a local (x.window and keys such as
// { window: 1 } are fine). A word list on the masked source, blind inside template literals. The pure-core typecheck
// (tsconfig.core.json) is the wider net: it rejects every undeclared global, also console, setTimeout, fetch. performance is
// allowed, so it is not listed.
const DOM_GLOBALS = new RegExp('(?<![\\w$])(?:document|window|navigator|localStorage|sessionStorage|indexedDB|requestAnimationFrame|cancelAnimationFrame'
  + '|requestIdleCallback|getComputedStyle|matchMedia|customElements|XMLHttpRequest|WebSocket|DOMParser|MutationObserver|ResizeObserver'
  + '|IntersectionObserver|OffscreenCanvas|CanvasRenderingContext2D|WebGL2?RenderingContext|ImageData|ImageBitmap|createImageBitmap'
  + '|AudioContext|FileReader|(?:HTML|SVG)\\w*Element)(?![\\w$])', 'g');
// Ways around the pure-core typecheck, refused in pure directories. The typecheck trusts the declarations it is given, so a
// pure file must not bring its own: host globals are declared in types/core-env.d.ts and nowhere else. This stops slips and
// shortcuts ("the compiler does not know fetch, so declare it"); it is not a sandbox against code written to hide host access.
const PURE_ESCAPES = [
  [/(?<![\w$])(?:globalThis|eval)(?![\w$])/g, (x) => `uses ${x}, which reaches host globals past the typecheck`],
  [/(?<![\w$.])(?:new\s+)?Function\s*\(/g, () => 'builds code with the Function constructor'],
  [/(?<![\w$.])declare\s+(?:global|module|namespace|const|let|var|function|class|abstract|enum)(?![\w$])/g, () => 'declares an ambient name (host globals of the pure core: types/core-env.d.ts only)'],
];
const PURE_COMMENTS = [
  [/@ts-(?:nocheck|ignore|expect-error)/, (x) => `switches the typecheck off with ${x}`],
  [/^\/\/\/\s*<\s*(?:reference|amd-)[^>]*>?/, (x) => `pulls declarations in with ${x.replace(/\s+/g, ' ')} (libs and types of the pure core: tsconfig.core.json only)`],
];
function pureUses(rel, sc) { // -> [{ text, line, more }], the first line per kind of use
  const { m } = sc, seen = new Map();
  const add = (key, text, idx) => { const u = seen.get(key); if (u) u.more++; else seen.set(key, { text, line: m.slice(0, idx).split('\n').length, more: 0 }); };
  const bare = (mt) => { // false for a property access (x.window) and for a key or member name ({ window: 1 })
    let k = mt.index - 1;
    while (k >= 0 && /\s/.test(m[k])) k--;
    if (m[k] === '.' && m.slice(k - 2, k + 1) !== '...') return false;
    return m[k] === '?' || !/^\s*\??\s*:/.test(m.slice(mt.index + mt[0].length, mt.index + mt[0].length + 40));
  };
  if (/\.d\.[cm]?ts$/.test(rel)) add('d.ts', 'is a declaration file (host globals of the pure core: types/core-env.d.ts only)', 0);
  else if (!/\.[cm]?tsx?$/.test(rel)) add('js', 'is not TypeScript, so the pure-core typecheck does not see it', 0);
  for (const mt of m.matchAll(DOM_GLOBALS)) if (bare(mt)) add(mt[0], `uses DOM global ${mt[0]}`, mt.index);
  for (const [re, text] of PURE_ESCAPES) for (const mt of m.matchAll(re)) if (bare(mt)) add(re.source, text(mt[0]), mt.index);
  for (const c of sc.comments) for (const [re, text] of PURE_COMMENTS) { const x = re.exec(c.t); if (x) add(re.source, text(x[0]), c.s); }
  return [...seen.values()];
}
function resolve(from, spec) {
  // './x' and '../x' are files next to the importer, '/x' is a file from the project root (Vite); everything else is a package
  if (!spec.startsWith('.') && !spec.startsWith('/')) return null;
  const clean = spec.replace(/[?#].*$/, '');
  const base = path.posix.normalize(spec.startsWith('/') ? clean.replace(/^\/+/, '') : path.posix.join(path.posix.dirname(from), clean));
  for (const c of [base, ...SRC_EXT.map((x) => base + x), ...SRC_EXT.map((x) => base + '/index' + x)]) {
    const abs = path.join(ROOT, c);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return c;
  }
  return base;
}
function violations(files) {
  const out = [], unruled = new Set();
  for (const f of files) {
    const L = layerOf(f.rel), R = RULES[L];
    if (!R && !unruled.has(L)) { // once per directory, at its first file
      unruled.add(L);
      out.push(`${f.rel}:1 is in src/${L}/, a directory without a layering rule (add it to RULES in scripts/codemap.mjs and to the module table in docs/ARCHITECTURE.md)`);
    }
    if (f.bad) out.push(`${f.rel}:${f.badLine} has brackets the scanner cannot balance, so this file cannot be checked (rewrite the line or fix the scanner in scripts/codemap.mjs)`);
    for (const u of f.unchecked) out.push(`${f.rel}:${u.line} has a ${u.what}, which cannot be checked (name the module in a string literal)`);
    for (const im of f.imports) {
      const t = resolve(f.rel, im.spec);
      if (!t) { if (R && R.pkg !== '*' && !R.pkg.includes(pkgOf(im.spec))) out.push(`${f.rel}:${im.line} imports ${im.spec}`); continue; }
      const tl = layerOf(t);
      let bad = /^(tests|scripts)\//.test(t) || t.startsWith('../'), why = '';
      if (!bad && R) {
        if (!t.startsWith('src/')) bad = !((R.own && tl === L) || (R.other && R.other.test(t)));
        else if (R.typeOnly?.includes(tl)) { bad = !im.typeOnly; why = ' (only "import type" is allowed)'; }
        else bad = !R.src.includes(tl) && !(R.files && R.files.test(t));
      }
      if (bad) out.push(`${f.rel}:${im.line} imports ${t}${why}`);
    }
    for (const u of f.pure) out.push(`${f.rel}:${u.line || 1} ${u.text}${u.more ? ` (+${u.more} more)` : ''}`);
  }
  return out;
}
/** The rule table as text for the map: layers with the same rule share a line. */
function layeringText() {
  const names = (ls) => { // model,world,map,climate2d -> pure; ui,three,editor,io,i18n -> app (in place of the first member)
    const l = ls.slice();
    for (const [grp, nm] of [[PURE, 'pure'], [APP, 'app']]) if (grp.every((g) => l.includes(g))) l.splice(l.indexOf(grp[0]), grp.length, nm);
    return l.join(',');
  };
  const desc = (L, r) => [ // names its own layer only for top-level trees, so src layers with equal rules get equal text
    names([...(r.own ? [L] : []), ...r.src]), r.typeOnly && `"import type" from ${r.typeOnly.join(',')}`,
    r.filesText, r.pkg === '*' ? 'any package' : r.pkg.length ? 'packages ' + r.pkg.join(',') : 'no packages', r.otherText, r.pure && 'no DOM globals, nothing around the pure-core typecheck',
  ].filter(Boolean).join('; ');
  const groups = new Map(); // rule text -> layers
  for (const [L, r] of Object.entries(RULES)) { const d = desc(L, r); groups.set(d, [...(groups.get(d) ?? []), L]); }
  return [
    `pure=${PURE.join(',')} app=${APP.join(',')} root=files directly under src/; nothing imports tests/, scripts/; a src directory without a rule is a violation; rules: scripts/codemap.mjs`,
    ...[...groups].map(([d, ls]) => `${names(ls)} -> ${d}`),
  ];
}

// ---- Output ----
const short = (r) => r.replace(/^src\//, '');
function entryText(f, name) {
  const L = [`${name} ${f.lines}L${f.bad ? ' [unbalanced brackets: entry may be incomplete]' : ''}${f.purpose ? ' - ' + f.purpose : ''}`];
  const uses = [...new Set(f.imports.map((i) => resolve(f.rel, i.spec)).filter((t) => t && t !== f.rel).map((t) => short(t).replace(/\.tsx?$/, '')))].sort(cmp);
  if (uses.length) L.push('uses: ' + uses.join(', '));
  const groups = { iface: [], type: [], const: [], enum: [], export: [], default: [] };
  for (const e of f.exps) {
    const d = e.doc ? sentences(e.doc)[0] : '', doc = d && d.length <= DOC_MAX ? ' - ' + d : '';
    if (e.k === 'fn') L.push('fn ' + e.sig + doc);
    else if (e.k === 'cls') L.push(`cls ${e.name}${e.methods.length ? ': ' + e.methods.join(', ') : ''}${doc}`);
    else if (e.k === 'inst') L.push(`const ${e.name} = new ${e.cls}: ${e.methods.join(', ')}`);
    else if (e.k === 'iface') groups.iface.push(`${e.name}{${e.fields}}`);
    else if (e.k === 'reexport') L.push(`reexport ${e.names ? e.names.join(', ') : '*'} from ${e.from}`);
    else groups[e.k].push(...(e.names || [e.name]));
  }
  for (const [k, v] of Object.entries(groups)) if (v.length) L.push(`${k}: ${v.join(' ')}`);
  return L.join('\n');
}
function build() {
  const files = ROOTS.flatMap((r) => walk(r, SRC_EXT)).map((rel) => parseFile(rel, rd(rel)));
  const rootIdx = (rel) => ROOTS.indexOf(rel.split('/')[0]);
  files.sort((a, b) => rootIdx(a.rel) - rootIdx(b.rel) || cmp(path.posix.dirname(a.rel), path.posix.dirname(b.rel)) || cmp(a.rel, b.rel));
  const entries = files.map((f) => ({ rel: f.rel, text: entryText(f, path.posix.basename(f.rel)), full: entryText(f, f.rel) }));
  const list = (dir, exts) => { const l = walk(dir, exts).map((r) => r.slice(dir.length + 1)); return l.length ? `${dir}: ${l.join(' ')}` : ''; };
  const viol = violations(files);
  const lines = ['# CODEMAP (generated by scripts/codemap.mjs; do not edit)', 'fn=function cls=class: public methods (get x=accessor) iface=interface{fields} L=lines uses=internal imports; paths relative to src/ (plugin/, electron/ keep their prefix)'];
  let dir = null;
  for (const e of entries) {
    const d = path.posix.dirname(short(e.rel));
    if (d !== dir) { lines.push(`## ${d}/`); dir = d; }
    lines.push(e.text);
  }
  lines.push('## other', ...[list('tests', ['.ts']), list('scripts', ['.ts', '.mjs', '.cjs']), list('config', ['.json']), list('src', ['.css', '.html'])].filter(Boolean));
  lines.push('## Layering', ...layeringText());
  lines.push(viol.length ? viol.join('\n') : 'violations: none');
  return { text: lines.join('\n') + '\n', entries, viol, files };
}

// ---- CLI ----
const RULES_HINT = 'codemap: the rules are RULES in scripts/codemap.mjs, a mirror of the module table in docs/ARCHITECTURE.md; changing one is a structural decision';
function main(args) { // returns the exit code (no process.exit: stdout is flushed safely)
  const flags = args.filter((a) => a.startsWith('--')), frags = args.filter((a) => !a.startsWith('--')).map((a) => a.replace(/\\/g, '/').toLowerCase());
  const unknown = flags.find((a) => a !== '--check' && a !== '--stdout');
  if (unknown) { console.log(`codemap: unknown option ${unknown}`); return 2; }
  const { text, entries, viol, files } = build();
  if (flags.includes('--check')) { // violations first and with file:line, even when the map is stale at the same time
    const cur = fs.existsSync(path.join(ROOT, OUT)) ? rd(OUT) : null;
    const why = cur === null ? `${OUT} missing (run: npm run -s map)` : cur !== text ? `${OUT} stale (run: npm run -s map)` : '';
    for (const v of viol) console.log('violation: ' + v);
    if (viol.length) console.log(RULES_HINT);
    if (why) console.log('codemap: ' + why);
    if (!why && !viol.length) console.log('codemap ok');
    return why || viol.length ? 1 : 0;
  }
  if (flags.includes('--stdout')) { process.stdout.write(text); return 0; }
  if (frags.length) {
    const hit = entries.filter((e) => frags.some((a) => e.rel.toLowerCase().includes(a)));
    if (hit.length) process.stdout.write(hit.map((e) => e.full).join('\n') + '\n'); else console.log('codemap: no match');
    return hit.length ? 0 : 1;
  }
  fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, OUT), text);
  console.log(`codemap: ${files.length} files, ${files.reduce((s, f) => s + f.lines, 0)} lines, ${(Buffer.byteLength(text) / 1000).toFixed(1)} kB -> ${OUT}`);
  for (const v of viol) console.log('violation: ' + v);
  if (viol.length) console.log(RULES_HINT);
  return viol.length ? 1 : 0;
}
process.exitCode = main(process.argv.slice(2));
