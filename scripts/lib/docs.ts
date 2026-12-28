// The checks of the documentation (milestone M21), used by scripts/docs.ts and tests/docs.test.ts.
// Contract: reads files of the repository only; writes nothing but the limits blocks, and only through writeLimits().
// - limits: the "Limits" sections of README.md and README.de.md equal what src/ui/assumptions.ts gives;
// - links: every relative link and image of a Markdown file points at a file that exists (and at a heading in it);
// - deny list: no file that git would publish holds a local vault or user-profile path (one regular expression per
//   line in the untracked file docs-deny.local.txt adds more, for example names that must stay private);
// - licence: package.json names the licence that LICENSE holds.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { getLang, setLang, type Lang } from '../../src/i18n/t';
import { assumptions } from '../../src/ui/assumptions';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const READMES: [string, Lang][] = [['README.md', 'en'], ['README.de.md', 'de']];
const BEGIN = '<!-- limits:begin';
const END = '<!-- limits:end -->';

/** The lines between the two markers, for one language. */
export function limitsBlock(lang: Lang): string {
  const before = getLang();
  setLang(lang);
  try {
    return assumptions().filter((a) => a.limit).map((a) => `- **${a.topic}:** ${a.limit}`).join('\n');
  } finally {
    setLang(before);
  }
}

function withLimits(file: string, lang: Lang): { old: string; fresh: string } {
  const old = readFileSync(join(ROOT, file), 'utf8');
  const nl = old.includes('\r\n') ? '\r\n' : '\n';
  const text = old.replace(/\r\n/g, '\n');
  const a = text.indexOf(BEGIN), b = text.indexOf(END);
  if (a < 0 || b < a) throw new Error(`${file}: the markers of the limits block are missing`);
  const head = text.indexOf('\n', a) + 1;
  const fresh = text.slice(0, head) + limitsBlock(lang) + '\n' + text.slice(b);
  return { old, fresh: fresh.replace(/\n/g, nl) };
}

/** Rewrites the limits blocks; returns the files that changed. */
export function writeLimits(): string[] {
  const changed: string[] = [];
  for (const [file, lang] of READMES) {
    const { old, fresh } = withLimits(file, lang);
    if (old !== fresh) {
      writeFileSync(join(ROOT, file), fresh);
      changed.push(file);
    }
  }
  return changed;
}

export function limitsProblems(): string[] {
  return READMES.filter(([file, lang]) => {
    const { old, fresh } = withLimits(file, lang);
    return old !== fresh;
  }).map(([file]) => `${file}: the limits section is out of date (npm run -s docs -- --write)`);
}

/** Every file git would publish: tracked, plus new files that are not ignored. Null outside a git checkout. */
export function publishedFiles(): string[] | null {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });
    return [...new Set(out.split('\0'))].filter((f) => f && existsSync(join(ROOT, f)));
  } catch {
    return null;
  }
}

/** A heading as GitHub turns it into an anchor. */
export const slug = (heading: string): string =>
  heading.trim().toLowerCase().replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

/** Markdown without fenced and inline code, so that examples do not count as links or headings. */
const prose = (md: string): string => md.replace(/\r\n/g, '\n').replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '``');

const anchors = (md: string): Set<string> => {
  const noFences = md.replace(/\r\n/g, '\n').replace(/^(```|~~~)[\s\S]*?^\1/gm, '');
  return new Set([...noFences.matchAll(/^#{1,6}\s+(.*)$/gm)].map((m) => slug(m[1].replace(/`/g, ''))));
};

/** Whether the path exists with exactly this spelling: Windows forgives the letter case, GitHub does not. */
function exists(abs: string, root: string): boolean {
  let dir = root;
  for (const part of relative(root, abs).split(/[\\/]/).filter(Boolean)) {
    if (!existsSync(dir) || !readdirSync(dir).includes(part)) return false;
    dir = join(dir, part);
  }
  return true;
}

/** Targets of inline links and images (also one inside the other), reference definitions and HTML href / src. */
function targets(md: string): string[] {
  const text = prose(md);
  const found = [
    ...text.matchAll(/\]\(\s*(<[^>\n]*>|[^)\s]+)/g),
    ...text.matchAll(/^ {0,3}\[[^\]\n^]+\]:\s*(<[^>\n]*>|\S+)/gm),
    ...text.matchAll(/<(?:a|img|source)\b[^>]*?\b(?:href|src|srcset)=["']([^"']*)["']/gi),
  ];
  return found.map((m) => m[1].replace(/^<|>$/g, ''));
}

/** Broken relative links of one Markdown text that lives at `file` (path from the root). */
export function linkProblems(file: string, md: string, root = ROOT): string[] {
  const out: string[] = [];
  for (const target of targets(md)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue; // http, mailto, obsidian, …
    const [path, hash] = target.split('#');
    const abs = path ? resolve(root, dirname(file), decodeURIComponent(path)) : resolve(root, file);
    if (relative(root, abs).startsWith('..')) out.push(`${file}: link leaves the repository: ${target}`);
    else if (!exists(abs, root)) out.push(`${file}: broken link ${target}`);
    else if (hash && abs.endsWith('.md') && !anchors(readFileSync(abs, 'utf8')).has(hash)) out.push(`${file}: no heading for ${target}`);
  }
  return out;
}

/** What must not be published. The sources are written so that they do not match themselves. */
export const DENY: [string, RegExp][] = [
  // a drive folder of that name at any depth, its Git Bash spelling and the URL-encoded form of an obsidian:// link
  ['a path to an Obsidian folder', /\b[A-Za-z]:(?:[\\/]+[^\\/\r\n"'`<>|*?:]+)*?[\\/]+Obsidian\b|(?<![\w.~-])\/[a-z]\/Obsidian\b|[A-Za-z]%3A(?:%5C|%2F)[^\s"'&]*?Obsidian/i],
  ['a user-profile path', /\b[A-Za-z]:[\\/]+Users[\\/]+\w|(?<![\w.~-])\/[a-z]\/Users\/\w/i],
];

/** Text of a file as Windows editors may have saved it: UTF-16 with a byte-order mark, or UTF-8 with or without. */
export function decodeText(bytes: Uint8Array): string | null {
  const b = Buffer.from(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return b.toString('utf16le', 2);
  if (b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.subarray(2)).swap16().toString('utf16le');
  return b.includes(0) ? null : b.toString('utf8').replace(/^\uFEFF/, '');
}

function denyList(): [string, RegExp][] {
  const local = join(ROOT, 'docs-deny.local.txt');
  if (!existsSync(local)) return DENY;
  const text = decodeText(readFileSync(local));
  if (text === null) throw new Error('docs-deny.local.txt is not a text file (save it as UTF-8)');
  const own = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  return [...DENY, ...own.map((l): [string, RegExp] => ['an entry of docs-deny.local.txt', new RegExp(l, 'i')])];
}

/** Text of a published file: a ZIP container (world files) is unpacked, other binary files are skipped. */
function textsOf(file: string): [string, string][] {
  const bytes = readFileSync(join(ROOT, file));
  if (file.endsWith('.world')) return Object.entries(unzipSync(bytes)).map(([n, b]) => [`${file}/${n}`, strFromU8(b)]);
  const text = decodeText(bytes);
  return text === null ? [] : [[file, text]];
}

export function denyProblems(files: string[]): string[] {
  const list = denyList();
  const out: string[] = [];
  for (const file of files) {
    for (const [where, text] of textsOf(file)) {
      for (const [what, re] of list) {
        const m = re.exec(text);
        if (m) out.push(`${where}:${text.slice(0, m.index).split('\n').length} holds ${what}`);
      }
    }
  }
  return out;
}

const SPDX: Record<string, string> = { 'MIT License': 'MIT' };

export function licenceProblems(): string[] {
  const first = readFileSync(join(ROOT, 'LICENSE'), 'utf8').split(/\r?\n/)[0].trim();
  const named = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { license?: string }).license;
  return named && SPDX[first] === named ? [] : [`package.json says licence "${named ?? '(none)'}", LICENSE begins "${first}"`];
}

export function docProblems(): string[] {
  const files = publishedFiles();
  const md = (files ?? READMES.map(([f]) => f)).filter((f) => f.endsWith('.md'));
  return [
    ...limitsProblems(),
    ...licenceProblems(),
    ...md.flatMap((f) => linkProblems(f, readFileSync(join(ROOT, f), 'utf8'))),
    ...(files ? denyProblems(files) : []),
  ];
}
