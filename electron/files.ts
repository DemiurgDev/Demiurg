// Disk access of the desktop shell, without Electron (tests drive it directly).
// Contract: writeFileAtomic writes the bytes to a hidden temp file next to the target (".<name>.<pid>-<n>.tmp", a dot
// file, so a vault indexer skips it), flushes it to disk and renames it over the target, so a reader sees either the
// old or the new file, never half of one. The rename is retried a few times on Windows' transient EPERM/EBUSY/EACCES
// (an indexer or a virus scanner holding the file). On any failure the temp file is removed and the target stays as
// it was. A symlinked target is followed: the link stays and the file it points to is replaced (a dangling link is
// replaced by a plain file; symlinks are untested here, creating one needs developer mode on Windows).
// Not captured: a hard-linked target loses the link (the other names keep the old bytes), and the replaced file gets
// default permissions and attributes (no ACL copy); the directory is not fsynced; a temp file left by a crash between
// write and rename stays (a hidden dot file). worldFileArg picks the world file a command line names.
import { open, readFile, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';

export const WORLD_EXT = '.world';
const RETRY = ['EPERM', 'EBUSY', 'EACCES'];
let counter = 0;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function tempPathFor(target: string): string {
  return join(dirname(target), `.${basename(target)}.${process.pid}-${++counter}.tmp`);
}

export async function writeFileAtomic(path: string, bytes: Uint8Array): Promise<void> {
  const target = await realpath(path).catch(() => path);
  const tmp = tempPathFor(target);
  try {
    const fh = await open(tmp, 'wx');
    try {
      await fh.writeFile(bytes);
      await fh.sync();
    } finally {
      await fh.close();
    }
    for (let k = 0; ; k++) {
      try {
        await rename(tmp, target);
        return;
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code ?? '';
        if (k >= 4 || !RETRY.includes(code)) throw e;
        await sleep(40 * (k + 1));
      }
    }
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

export async function readFileBytes(path: string): Promise<Uint8Array> {
  const b = await readFile(path);
  return new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

/** The last argument that ends in .world (flags skipped), resolved against `cwd`; null when there is none. */
export function worldFileArg(argv: readonly string[], cwd: string): string | null {
  for (let i = argv.length - 1; i >= 1; i--) {
    const a = argv[i];
    if (!a.startsWith('-') && extname(a).toLowerCase() === WORLD_EXT) return resolve(cwd, a);
  }
  return null;
}

/** `p` with .world appended when it has no extension at all (a save dialog without filter support). */
export function withWorldExt(p: string): string {
  return extname(p) === '' ? p + WORLD_EXT : p;
}
