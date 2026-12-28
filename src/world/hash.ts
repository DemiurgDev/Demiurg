// Hashes: FNV-1a 64-bit (content hash for caches and fixtures) and CRC-32 (ZIP entry checksums).
// Contract: pure, deterministic on every platform; FNV-1a 64 follows the reference
// (offset basis 0xcbf29ce484222325, prime 0x100000001b3) and returns 16 lower-case hex digits.

/** Incremental FNV-1a 64; the state is kept in four 16-bit limbs so plain doubles never overflow. */
export class Fnv64 {
  private a = 0x2325; // limbs of the offset basis, least significant first
  private b = 0x8422;
  private c = 0x9ce4;
  private d = 0xcbf2;

  update(bytes: Uint8Array): this {
    let a = this.a, b = this.b, c = this.c, d = this.d;
    for (let k = 0; k < bytes.length; k++) {
      a ^= bytes[k];
      // multiply by 0x100000001b3 = 2^40 + 0x1b3: limb 2 gets the 2^40 part as << 8 of limb 0
      const v0 = a * 0x1b3;
      const v1 = b * 0x1b3 + (v0 >>> 16);
      const v2 = c * 0x1b3 + a * 0x100 + (v1 >>> 16);
      const v3 = d * 0x1b3 + b * 0x100 + (v2 >>> 16);
      a = v0 & 0xffff; b = v1 & 0xffff; c = v2 & 0xffff; d = v3 & 0xffff;
    }
    this.a = a; this.b = b; this.c = c; this.d = d;
    return this;
  }

  /** The same steps over 16-bit words instead of bytes: half the work, and another hash than update() of the same
   *  memory. For hashes that never leave the running app (worldMapHash). Independent of the host's byte order. */
  updateWords(words: Int16Array | Uint16Array): this {
    let a = this.a, b = this.b, c = this.c, d = this.d;
    for (let k = 0; k < words.length; k++) {
      a ^= words[k] & 0xffff;
      const v0 = a * 0x1b3;
      const v1 = b * 0x1b3 + (v0 >>> 16);
      const v2 = c * 0x1b3 + a * 0x100 + (v1 >>> 16);
      const v3 = d * 0x1b3 + b * 0x100 + (v2 >>> 16);
      a = v0 & 0xffff; b = v1 & 0xffff; c = v2 & 0xffff; d = v3 & 0xffff;
    }
    this.a = a; this.b = b; this.c = c; this.d = d;
    return this;
  }

  /** Hashes the UTF-8 bytes of `s`. */
  updateString(s: string): this {
    return this.update(utf8(s));
  }

  digest(): string {
    const h = (x: number) => x.toString(16).padStart(4, '0');
    return h(this.d) + h(this.c) + h(this.b) + h(this.a);
  }
}

export function fnv1a64(bytes: Uint8Array | string): string {
  return new Fnv64().update(typeof bytes === 'string' ? utf8(bytes) : bytes).digest();
}

/** UTF-8 encoding without TextEncoder (not part of the pure-core globals). */
export function utf8(s: string): Uint8Array {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0) as number;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

let CRC_TABLE: Uint32Array | null = null;

/** CRC-32 (IEEE 802.3, as in ZIP), unsigned. */
export function crc32(bytes: Uint8Array): number {
  let t = CRC_TABLE;
  if (!t) {
    t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    CRC_TABLE = t;
  }
  let c = 0xffffffff;
  for (let k = 0; k < bytes.length; k++) c = t[(c ^ bytes[k]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
