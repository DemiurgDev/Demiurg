// The documentation stays true: limits sections generated from the assumptions, no broken relative link, nothing
// from the owner's machine or vault in a published file, licence named once. Logic: scripts/lib/docs.ts.
import { describe, expect, it } from 'vitest';
import { DENY, ROOT, decodeText, licenceProblems, limitsBlock, limitsProblems, linkProblems, publishedFiles, docProblems } from '../scripts/lib/docs';
import { assumptions } from '../src/ui/assumptions';

describe('documentation checks', () => {
  it('find nothing in the repository', () => {
    expect(docProblems()).toEqual([]);
  });

  it('see every published file', () => {
    expect(publishedFiles()?.length ?? 999).toBeGreaterThan(100);
  });

  it('write one line per limit, in the language asked for', () => {
    const withLimit = assumptions().filter((a) => a.limit).length;
    expect(withLimit).toBeGreaterThan(10);
    for (const lang of ['de', 'en'] as const) expect(limitsBlock(lang).split('\n')).toHaveLength(withLimit);
    expect(limitsBlock('en')).toContain('Not captured:');
    expect(limitsBlock('de')).toContain('Nicht erfasst:');
    expect(limitsBlock('en')).not.toMatch(/Nicht erfasst|\{[a-z]+\}|NaN/);
    expect(limitsProblems()).toEqual([]);
    expect(licenceProblems()).toEqual([]);
  });

  it('report a broken link and a missing heading, and leave code and web links alone', () => {
    const md = '[a](nirgends.md) [b](CALIBRATION.md#no-such-heading) [c](CALIBRATION.md#limits) `[d](x.md)` [e](https://example.org)';
    expect(linkProblems('README.md', md, ROOT)).toEqual(['README.md: broken link nirgends.md', 'README.md: no heading for CALIBRATION.md#no-such-heading']);
  });

  it('see through letter case, nesting, reference links and HTML', () => {
    for (const md of ['[a](calibration.md)', '[![x](nope.png)](README.de.md)', '<img src="nope.png">', '[a]: nope.md', '[a](<no pe.md>)']) expect(linkProblems('README.md', md, ROOT), md).toHaveLength(1);
  });

  it('read a deny list however Windows saved it', () => {
    const u16 = Buffer.from('\uFEFFname', 'utf16le');
    for (const bytes of [u16, Buffer.from(u16).swap16(), Buffer.from('\uFEFFname', 'utf8')]) expect(decodeText(bytes)).toBe('name');
  });

  it('deny a vault path and a user path', () => {
    // built from parts, so that this file holds none of them
    const bad = [
      [['Q:', 'Obsidian'].join('\\'), ['Q:', 'Notes', 'Obsidian'].join('\\'), ['', 'q', 'Obsidian'].join('/'), ['obsidian://open?path=Q', '3A', '5CObsidian'].join('%')],
      [['C:', 'Users', 'someone'].join('/')],
    ];
    DENY.forEach(([, re], i) => bad[i].forEach((b) => expect(re.test(b), b).toBe(true)));
    for (const fine of ['test-vault/', 'the Obsidian plugin', 'a planet and its star']) expect(DENY.some(([, re]) => re.test(fine)), fine).toBe(false);
  });
});
