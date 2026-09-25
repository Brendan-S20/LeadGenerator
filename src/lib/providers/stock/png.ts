/**
 * A solid-color PNG encoder for the fake stock provider, so dev and tests get
 * real, decodable image bytes at the declared size without a binary fixture in
 * the repository and without a network call. Truecolor, 8 bits per channel, no
 * interlace, filter 0 on every row.
 */

import { deflateSync } from "node:zlib";

const CRC_TABLE: readonly number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table.push(c >>> 0);
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** Largest edge the fake will encode; keeps a test from allocating something silly. */
export const MAX_SOLID_PNG_EDGE = 4096;

export function solidPng(width: number, height: number, color: Rgb): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError("solidPng needs positive integer dimensions");
  }
  if (width > MAX_SOLID_PNG_EDGE || height > MAX_SOLID_PNG_EDGE) {
    throw new RangeError(`solidPng caps each edge at ${MAX_SOLID_PNG_EDGE}`);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolor
  header[10] = 0; // deflate
  header[11] = 0; // adaptive filtering, filter 0 used on every row
  header[12] = 0; // no interlace

  const stride = width * 3 + 1;
  const row = Buffer.alloc(stride);
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 3] = color.r;
    row[2 + x * 3] = color.g;
    row[3 + x * 3] = color.b;
  }
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) row.copy(raw, y * stride);

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(
    Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]),
  );
}
