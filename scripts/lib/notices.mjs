// notices.mjs: the licence notices a built file carries with it. MIT asks for copyright and permission notice in
// every copy, and the single HTML file and the plugin's main.js are handed around on their own. The text is taken
// from LICENSE and the "Libraries built into the program" part of THIRD-PARTY.md, so there is one source.
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/** Demiurg's licence and those of the built-in libraries, as plain text. Throws when THIRD-PARTY.md has none. */
export function notices() {
  const md = read('THIRD-PARTY.md');
  const part = md.split('\n## Libraries built into the program\n')[1]?.split('\n## ')[0] ?? '';
  const libs = [...part.matchAll(/^### (.+)\n[\s\S]*?^```\n([\s\S]*?)```/gm)].map((m) => `${m[1]}\n\n${m[2].trim()}`);
  if (!libs.length) throw new Error('THIRD-PARTY.md: no licence text under "Libraries built into the program"');
  return [`Demiurg\n\n${read('LICENSE').trim()}`, 'This file contains these libraries.', ...libs].join('\n\n');
}

/** For the head of a script. */
export const scriptBanner = () => `/*!\n${notices().replace(/\*\//g, '* /')}\n*/`;

/** For the head of an HTML file. */
export const htmlBanner = () => `<!--\n${notices().replace(/--+/g, '-')}\n-->`;
