// Vault guard of the plugin copy script (M13): every target outside <repo>/test-vault throws, also when spelled with
// `..`, relative, in other letter case, or reached through a link (junction on Windows); the script's own self-test
// cases hold. Links are made in a temp directory only. Also: the test vault holds a readable 3-region world and one
// note per region that claims it.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { assertTestVaultTarget } from '../scripts/lib/vault-guard';
import { selfTestCases } from '../scripts/plugin-copy';
import { loadWorld } from '../plugin/world';

const REPO = resolve(__dirname, '..');
const tmp = mkdtempSync(join(tmpdir(), 'demiurg-guard-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const allowed = (target: string, root = REPO): boolean => {
  try { assertTestVaultTarget(target, root); return true; } catch { return false; }
};

describe('vault guard', () => {
  it('throws for the owner vault and anything else outside test-vault', () => {
    expect(() => assertTestVaultTarget('Z:\\MyVault', REPO)).toThrow(/vault guard: refusing/);
    for (const t of ['Z:\\MyVault\\.obsidian\\plugins\\demiurg', REPO, join(REPO, 'test-vault-x'), join(REPO, 'test-vault', '..'), '../test-vault', 'test-vault/../dist']) {
      expect(allowed(t), t).toBe(false);
    }
  });

  it('allows test-vault and paths below it, also ones that do not exist yet', () => {
    expect(allowed(join(REPO, 'test-vault'))).toBe(true);
    expect(allowed('test-vault/.obsidian/plugins/demiurg/main.js')).toBe(true);
    expect(allowed(join(REPO, 'test-vault', 'neu', 'tief', 'datei.txt'))).toBe(true);
    if (process.platform === 'win32') expect(allowed(join(REPO, 'TEST-VAULT', 'x'))).toBe(true); // same folder there
  });

  it('follows links: a test-vault or a folder inside it that leads elsewhere is refused', () => {
    const outside = join(tmp, 'outside');
    mkdirSync(outside);
    const linkedRoot = join(tmp, 'repo-a');
    mkdirSync(linkedRoot);
    symlinkSync(outside, join(linkedRoot, 'test-vault'), 'junction');
    expect(allowed(join(linkedRoot, 'test-vault', 'x'), linkedRoot)).toBe(false);

    const root = join(tmp, 'repo-b');
    mkdirSync(join(root, 'test-vault'), { recursive: true });
    symlinkSync(outside, join(root, 'test-vault', 'escape'), 'junction');
    expect(allowed(join(root, 'test-vault', 'ok.txt'), root)).toBe(true);
    expect(allowed(join(root, 'test-vault', 'escape', 'main.js'), root)).toBe(false);
  });

  it('a dangling link inside test-vault is refused (its target is unknown)', () => {
    const root = join(tmp, 'repo-c');
    mkdirSync(join(root, 'test-vault'), { recursive: true });
    symlinkSync(join(tmp, 'not-there-yet'), join(root, 'test-vault', 'escape'), 'junction');
    expect(() => assertTestVaultTarget(join(root, 'test-vault', 'escape', 'main.js'), root)).toThrow(/link to a missing target/);
    expect(allowed(join(root, 'test-vault', 'escape'), root)).toBe(false);
  });

  it("the copy script's self-test cases hold", () => {
    for (const c of selfTestCases(REPO)) expect(allowed(c.target), c.target).toBe(c.ok);
  });
});

describe('test vault', () => {
  it('holds a readable world with three regions, each claimed by a note', () => {
    const r = loadWorld(readFileSync(join(REPO, 'test-vault', 'Welten', 'Beispiel.world')));
    if (!r.ok) throw new Error(r.message);
    expect(r.warnings).toEqual([]);
    const ids = r.doc.regions.map((x) => x.id);
    expect(ids).toHaveLength(3);
    const dir = join(REPO, 'test-vault', 'Länder');
    const claimed = readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => /^demiurg-region:\s*(\S+)$/m.exec(readFileSync(join(dir, f), 'utf8'))?.[1]);
    expect(claimed.sort()).toEqual([...ids].sort());
  });
});
