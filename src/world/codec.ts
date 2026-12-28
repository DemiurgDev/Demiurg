// Row-delta codec for 16-bit raster layers (format version 1, codec "row-delta-planes").
// Encoding, per row of `width` cells: the first value as is, then each value minus its left
// neighbour, both wrapped to 16 bits. The coded words are stored as two byte planes: all low
// bytes (cell order), then all high bytes. Smooth or constant rows become runs of 0x00/0xff,
// which deflate packs well. Byte order is fixed (little end first), independent of the host.
// Contract: decode(encode(x)) is bit-exact for every Int16Array/Uint16Array; pure; no allocation
// beyond the result. Changing this layout is a new format version.

/** Encodes a 16-bit raster (Int16Array or Uint16Array, same bits) of `width` cells per row. */
export function encodeRowDelta(data: Int16Array | Uint16Array, width: number): Uint8Array {
  const n = data.length;
  if (width <= 0 || n % width !== 0) throw new RangeError(`raster length ${n} is not a multiple of width ${width}`);
  const u = data instanceof Uint16Array ? data : new Uint16Array(data.buffer, data.byteOffset, n);
  const out = new Uint8Array(2 * n);
  for (let s = 0; s < n; s += width) {
    let prev = 0;
    for (let k = s; k < s + width; k++) {
      const v = u[k];
      const d = (v - prev) & 0xffff;
      prev = v;
      out[k] = d & 0xff;
      out[n + k] = d >>> 8;
    }
  }
  return out;
}

function decodeInto(bytes: Uint8Array, width: number, u: Uint16Array): void {
  const n = u.length;
  if (bytes.length !== 2 * n) throw new RangeError(`layer has ${bytes.length} bytes, expected ${2 * n}`);
  for (let s = 0; s < n; s += width) {
    let prev = 0;
    for (let k = s; k < s + width; k++) {
      prev = (prev + (bytes[k] | (bytes[n + k] << 8))) & 0xffff;
      u[k] = prev;
    }
  }
}

export function decodeRowDeltaU16(bytes: Uint8Array, width: number, cells: number): Uint16Array {
  const u = new Uint16Array(cells);
  decodeInto(bytes, width, u);
  return u;
}

export function decodeRowDeltaI16(bytes: Uint8Array, width: number, cells: number): Int16Array {
  const i = new Int16Array(cells);
  decodeInto(bytes, width, new Uint16Array(i.buffer));
  return i;
}
