// IndexedDB DraftStore: one record ("current") in the object store "draft" of the database "demiurg".
// Contract: DOM (indexedDB). load() resolves null when IndexedDB is missing, blocked (private mode), or the record
// is not shaped like a Draft; save() and clear() reject on failure so the caller can tell the user. The database is
// opened per call: drafts are written every few seconds at most.
import type { Draft, DraftStore } from './types';

const DB = 'demiurg';
const STORE = 'draft';
const KEY = 'current';

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB open blocked'));
  });
}

function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const t = d.transaction(STORE, mode);
        const r = f(t.objectStore(STORE));
        t.oncomplete = () => {
          d.close();
          resolve(r.result);
        };
        t.onerror = t.onabort = () => {
          d.close();
          reject(t.error ?? new Error('IndexedDB transaction failed'));
        };
      }),
  );
}

function isDraft(v: unknown): v is Draft {
  const d = v as Partial<Draft> | null;
  return !!d && d.bytes instanceof Uint8Array && (d.name === null || typeof d.name === 'string') && typeof d.dirty === 'boolean' && typeof d.savedAt === 'number' &&
    (d.ref === undefined || (typeof d.ref === 'object' && d.ref !== null && typeof d.ref.name === 'string'));
}

export class IdbDraftStore implements DraftStore {
  async load(): Promise<Draft | null> {
    try {
      const v = await tx('readonly', (s) => s.get(KEY));
      return isDraft(v) ? v : null;
    } catch {
      return null;
    }
  }
  async save(d: Draft): Promise<void> {
    await tx('readwrite', (s) => s.put(d, KEY));
  }
  async clear(): Promise<void> {
    await tx('readwrite', (s) => s.delete(KEY));
  }
}
