// Vault guard: the one check every plugin copy goes through. A target is allowed only when it lies inside
// <repo>/test-vault, after resolving `..`, relative paths, symlinks and junctions (of the target's nearest existing
// ancestor and of test-vault itself), case-insensitively on Windows. Everything else throws, the owner's real vault
// included. A target outside test-vault by its spelling is refused before any file-system call, so the guard does
// not even stat it; only targets inside by spelling are resolved further (links). Contract: path logic plus
// fs.realpathSync / existsSync inside the repository; it never writes.
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export const TEST_VAULT = 'test-vault';

/**
 * Real path of p: the realpath of its nearest existing ancestor plus the part that does not exist yet. A dangling
 * link on the way (a link whose target is missing, so existsSync says false) throws: its target is unknown.
 */
function realish(p: string): string {
  let head = p;
  const tail: string[] = [];
  while (!existsSync(head)) {
    if (lstatSync(head, { throwIfNoEntry: false })) throw new Error(`vault guard: ${head} is a link to a missing target`);
    const up = dirname(head);
    if (up === head) break;
    tail.unshift(head.slice(up.length).replace(/^[\\/]+/, ''));
    head = up;
  }
  const real = existsSync(head) ? realpathSync.native(head) : head;
  return tail.length ? join(real, ...tail) : real;
}

const norm = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);

/** Inside (or equal to) dir, both already real. */
function inside(p: string, dir: string): boolean {
  const r = relative(norm(dir), norm(p));
  return r === '' || (!r.startsWith('..') && !isAbsolute(r) && !r.split(sep).includes('..'));
}

/**
 * Returns the resolved target when it lies inside <root>/test-vault; throws otherwise. Also throws when test-vault
 * itself is a link that leads out of the repository.
 */
export function assertTestVaultTarget(target: string, root: string): string {
  const refuse = (why: string): never => { throw new Error(`vault guard: refusing ${target} (${why}); the only allowed target is <repo>/${TEST_VAULT}`); };
  const abs = resolve(root, target);
  if (!inside(abs, join(resolve(root), TEST_VAULT))) refuse('outside test-vault'); // by spelling: no fs call
  const repo = realish(resolve(root));
  const vault = realish(join(repo, TEST_VAULT));
  if (!inside(vault, repo)) throw new Error(`vault guard: ${TEST_VAULT} resolves to ${vault}, outside the repository ${repo}`);
  const real = realish(resolve(repo, target));
  if (!inside(real, vault)) refuse(`resolves to ${real}`);
  return real;
}
