// plugin-copy.ts: copies the built plugin (dist-plugin/main.js, manifest.json, styles.css) into the test vault,
// <repo>/test-vault/.obsidian/plugins/demiurg/. The target is hard-wired; there is no option to change it, and every
// write goes through the vault guard (scripts/lib/vault-guard.ts), which refuses anything outside <repo>/test-vault.
// It never calls the Obsidian CLI and never touches the owner's vault.
//   npm run -s plugin:copy                 build (scripts/build-plugin.mjs), then copy
//   npm run -s plugin:copy -- --self-test  check the guard against a list of bad and good targets; exit 1 on a miss
// Exit 0 ok, 1 failed, 2 wrong usage.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_VAULT, assertTestVaultTarget } from './lib/vault-guard';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = join(ROOT, TEST_VAULT, '.obsidian', 'plugins', 'demiurg');
const FILES = ['main.js', 'manifest.json', 'styles.css'];

/** Targets the guard must refuse, and ones it must allow (relative ones against the repo). */
export function selfTestCases(root: string): { target: string; ok: boolean }[] {
  return [
    { target: 'Z:\\MyVault', ok: false },
    { target: 'Z:\\MyVault\\.obsidian\\plugins\\demiurg', ok: false },
    { target: homedir(), ok: false },
    { target: tmpdir(), ok: false },
    { target: root, ok: false },
    { target: '.', ok: false },
    { target: '..', ok: false },
    { target: join(root, 'test-vault-evil'), ok: false },
    { target: join(root, 'test-vault', '..', 'src'), ok: false },
    { target: 'test-vault/../../Obsidian', ok: false },
    { target: join(root, 'dist-plugin'), ok: false },
    { target: join(root, 'test-vault'), ok: true },
    { target: join(root, 'test-vault', '.obsidian', 'plugins', 'demiurg'), ok: true },
    { target: 'test-vault/.obsidian/plugins/demiurg', ok: true },
  ];
}

function selfTest(): number {
  let bad = 0;
  for (const c of selfTestCases(ROOT)) {
    let allowed = true;
    try { assertTestVaultTarget(c.target, ROOT); } catch { allowed = false; }
    if (allowed !== c.ok) { bad++; console.log(`MISS ${c.ok ? 'refused' : 'allowed'} ${c.target}`); }
  }
  console.log(bad ? `vault guard self-test FAILED (${bad})` : `vault guard self-test ok (${selfTestCases(ROOT).length} cases)`);
  return bad ? 1 : 0;
}

function copy(): number {
  execFileSync(process.execPath, [join(ROOT, 'scripts', 'build-plugin.mjs')], { stdio: 'inherit' });
  const dir = assertTestVaultTarget(TARGET, ROOT);
  mkdirSync(dir, { recursive: true });
  for (const f of FILES) {
    const to = assertTestVaultTarget(join(dir, f), ROOT);
    rmSync(to, { force: true }); // a hard link here would make copyFileSync write into the file it shares bytes with
    copyFileSync(join(ROOT, 'dist-plugin', f), to);
  }
  console.log(`copied ${FILES.join(', ')} to ${TEST_VAULT}/.obsidian/plugins/demiurg`);
  return 0;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  if (argv.length > 1 || (argv.length === 1 && argv[0] !== '--self-test')) {
    console.error('usage: plugin-copy.ts [--self-test]');
    process.exit(2);
  }
  try {
    process.exit(argv[0] === '--self-test' ? selfTest() : copy());
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
