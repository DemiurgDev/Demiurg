// The desktop app's list of recently opened or saved world files, without Electron (tests drive it directly).
// Contract: at most RECENT_MAX absolute paths, newest first, each once (case-insensitive on Windows), and nothing
// else; kept as a JSON array in `file` (electron/main.ts puts it in the user-data dir), or only in memory when `file`
// is null. A list file that cannot be read or parsed counts as empty; a write that fails is ignored (the list is a
// convenience). Calls run one after the other. list() drops the entries whose file is gone and names them once; a
// file on a drive or share that is not there right now stays.
import { readFile, stat } from 'node:fs/promises';
import { parse } from 'node:path';
import { writeFileAtomic } from './files';

export const RECENT_MAX = 8;

export interface Recent {
  /** Puts `path` (absolute) at the top. */
  add(path: string): Promise<void>;
  list(): Promise<{ paths: string[]; dropped: string[] }>;
  /** The listed spelling of `path`; undefined when it is not on the list. */
  find(path: string): Promise<string | undefined>;
  remove(path: string): Promise<void>;
  clear(): Promise<void>;
}

const keyOf = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);

/** Only "there is no such file" counts as gone; a locked or unreadable one, or one on an unplugged drive, stays. */
export async function fileGone(path: string): Promise<boolean> {
  try {
    return !(await stat(path)).isFile();
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') return false;
    return stat(parse(path).root).then(() => true, () => false);
  }
}

export function createRecent(file: string | null): Recent {
  let memory: string[] | null = file === null ? [] : null;
  let queue: Promise<unknown> = Promise.resolve();

  async function read(): Promise<string[]> {
    if (memory) return memory;
    try {
      const v: unknown = JSON.parse(await readFile(file!, 'utf8'));
      memory = Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string' && p !== '').slice(0, RECENT_MAX) : [];
    } catch {
      memory = [];
    }
    return memory;
  }

  async function write(paths: string[]): Promise<void> {
    memory = paths;
    if (file === null) return;
    await writeFileAtomic(file, new TextEncoder().encode(JSON.stringify(paths, null, 2) + '\n')).catch(() => {});
  }

  const serial = <T>(f: () => Promise<T>): Promise<T> => {
    const r = queue.then(f);
    queue = r.catch(() => {});
    return r;
  };
  const without = (paths: string[], path: string): string[] => paths.filter((p) => keyOf(p) !== keyOf(path));

  return {
    add: (path) => serial(async () => write([path, ...without(await read(), path)].slice(0, RECENT_MAX))),
    list: () =>
      serial(async () => {
        const all = await read();
        const missing = await Promise.all(all.map(fileGone));
        const paths = all.filter((_, k) => !missing[k]);
        const dropped = all.filter((_, k) => missing[k]);
        if (dropped.length) await write(paths);
        return { paths, dropped };
      }),
    find: (path) => serial(async () => (await read()).find((p) => keyOf(p) === keyOf(path))),
    remove: (path) => serial(async () => write(without(await read(), path))),
    clear: () => serial(() => write([])),
  };
}
