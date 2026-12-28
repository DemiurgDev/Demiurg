// Minimal ZIP reader and deterministic ZIP writer for the world container.
// Reading: our own walk of the central directory (fflate's unzipSync checks neither CRC nor sizes
// before allocating), then fflate's raw inflate per entry, then a size and CRC-32 check.
// Writing: fflate's zipSync with a fixed timestamp, so equal input gives equal bytes on every host.
// Contract: readZipDirectory and extractZipEntry return verified data or throw a WorldError
// ('not-a-world' when there is no ZIP structure, 'corrupt' otherwise); an entry is never allocated
// beyond the caller's limit, and every loop is bounded by the file length. No zip64, no encryption, methods 0 and 8.

import { inflateSync, strFromU8, zipSync, type Zippable } from 'fflate';
import { WorldError, asWorldError } from './errors';
import { crc32 } from './hash';

/** Ordered entries: name -> uncompressed bytes. */
export type ZipEntries = Map<string, Uint8Array>;

const EOCD = 0x06054b50, CEN = 0x02014b50, LOC = 0x04034b50;

const u16 = (d: Uint8Array, o: number) => d[o] | (d[o + 1] << 8);
const u32 = (d: Uint8Array, o: number) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;

function corrupt(msg: string): never {
  throw new WorldError('corrupt', msg);
}

function findEocd(d: Uint8Array): number {
  const stop = Math.max(0, d.length - 22 - 0xffff);
  for (let e = d.length - 22; e >= stop; e--) if (u32(d, e) === EOCD) return e;
  throw new WorldError('not-a-world', d.length < 22 ? 'file is too short to be a world file' : 'not a ZIP container (no end-of-directory record)');
}

/** Where an entry lives in the container; from the central directory, not yet checked. */
export interface ZipEntryInfo {
  name: string;
  method: number;
  crc: number;
  csize: number;
  usize: number;
  /** Offset of the compressed data. */
  start: number;
}

/** Reads the central directory: entries in file order, keyed by name. Allocates nothing per entry. */
export function readZipDirectory(d: Uint8Array): Map<string, ZipEntryInfo> {
  const e = findEocd(d);
  const count = u16(d, e + 10), cdSize = u32(d, e + 12), cdOff = u32(d, e + 16);
  if (count === 0xffff || cdOff === 0xffffffff) corrupt('zip64 containers are not supported');
  if (u16(d, e + 4) !== 0 || u16(d, e + 6) !== 0 || u16(d, e + 8) !== count) corrupt('multi-part ZIP containers are not supported');
  if (cdOff + cdSize > e) corrupt('central directory lies outside the file');
  const out = new Map<string, ZipEntryInfo>();
  const spans: [number, number][] = [];
  let o = cdOff;
  for (let k = 0; k < count; k++) {
    if (o + 46 > e || u32(d, o) !== CEN) corrupt(`central directory entry ${k + 1} is damaged`);
    const flags = u16(d, o + 8), method = u16(d, o + 10), crc = u32(d, o + 16);
    const csize = u32(d, o + 20), usize = u32(d, o + 24);
    const nlen = u16(d, o + 28), xlen = u16(d, o + 30), clen = u16(d, o + 32), loc = u32(d, o + 42);
    if (o + 46 + nlen > e) corrupt(`central directory entry ${k + 1} is damaged`);
    const name = asWorldError('corrupt', `entry ${k + 1} has an unreadable name`, () =>
      strFromU8(d.subarray(o + 46, o + 46 + nlen), !(flags & 0x800)));
    o += 46 + nlen + xlen + clen;
    if (flags & 1) corrupt(`entry ${name} is encrypted`);
    if (method !== 0 && method !== 8) corrupt(`entry ${name} uses unknown compression method ${method}`);
    if (out.has(name)) corrupt(`entry ${name} appears twice`);
    if (method === 0 && csize !== usize) corrupt(`entry ${name} has inconsistent sizes`);
    if (loc + 30 > d.length || u32(d, loc) !== LOC) corrupt(`entry ${name}: local header is missing`);
    const start = loc + 30 + u16(d, loc + 26) + u16(d, loc + 28);
    if (start + csize > d.length) corrupt(`entry ${name} is truncated`);
    out.set(name, { name, method, crc, csize, usize, start });
    spans.push([loc, start + csize]);
  }
  // Entries must not share bytes: otherwise a small file could name the same data many times.
  spans.sort((a, b) => a[0] - b[0]);
  for (let k = 1; k < spans.length; k++) if (spans[k][0] < spans[k - 1][1]) corrupt('entries overlap in the container');
  if (spans.length && spans[spans.length - 1][1] > cdOff) corrupt('entry data runs into the central directory');
  return out;
}

/** Decompresses and checks one entry; refuses before allocating when it claims more than `max` bytes. */
export function extractZipEntry(d: Uint8Array, info: ZipEntryInfo, max: number): Uint8Array {
  const { name, usize } = info;
  if (usize > max) corrupt(`entry ${name} claims ${usize} bytes, more than the ${max} allowed`);
  const raw = d.subarray(info.start, info.start + info.csize);
  const data = info.method === 0
    ? raw.slice()
    : asWorldError('corrupt', `entry ${name} cannot be decompressed`, () => inflateSync(raw, { out: new Uint8Array(usize) }));
  if (data.length !== usize) corrupt(`entry ${name} decompressed to ${data.length} bytes, expected ${usize}`);
  if (crc32(data) !== info.crc) corrupt(`entry ${name} fails its checksum`);
  return data;
}

/** Fixed DOS timestamp 1980-01-01 00:00 local; fflate writes local fields, so this is host independent. */
const MTIME = new Date(1980, 0, 1, 0, 0, 0);

/** Writes the entries in map order, deflated (level 6) or stored (level 0), with a fixed timestamp. */
export function writeZip(entries: ZipEntries, level: 0 | 6 = 6): Uint8Array {
  const z: Zippable = {};
  for (const [name, data] of entries) z[name] = [data, { level, mtime: MTIME }];
  return zipSync(z, { mtime: MTIME });
}
