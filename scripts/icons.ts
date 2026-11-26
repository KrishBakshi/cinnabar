/* Draws the Cinnabar icon (a heavy, square-cut ¶ in white on a cinnabar tile) as PNGs at 16, 32, 48 and 128 px.
 * No image libraries: each pixel is 4×4 supersampled against the same shapes as the design's SVG. */
import { deflateSync } from "node:zlib";
import { mkdir } from "node:fs/promises";

const TILE = [0xc2, 0x3b, 0x22];
const MARK = [0xff, 0xff, 0xff];

/** Inside the pilcrow, in the design's 100 × 100 space (already shifted left by 2 like the SVG). */
function inMark(x: number, y: number): boolean {
  const X = x + 2;
  const inRect = (x0: number, x1: number, y0: number, y1: number) => X >= x0 && X <= x1 && y >= y0 && y <= y1;
  const bowl = inRect(42, 62, 20, 54) || (X <= 42 && (X - 42) ** 2 + (y - 37) ** 2 <= 17 ** 2);
  return bowl || inRect(50, 62, 54, 80) || inRect(62, 80, 20, 30) || inRect(68, 80, 30, 80);
}

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function png(size: number): Uint8Array {
  const raw = new Uint8Array(size * (size * 4 + 1));
  const S = 4;
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0; // filter: none
    for (let px = 0; px < size; px++) {
      let cover = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        if (inMark(((px + (sx + 0.5) / S) / size) * 100, ((py + (sy + 0.5) / S) / size) * 100)) cover++;
      }
      const a = cover / (S * S);
      const o = py * (size * 4 + 1) + 1 + px * 4;
      for (let ch = 0; ch < 3; ch++) raw[o + ch] = Math.round(TILE[ch]! * (1 - a) + MARK[ch]! * a);
      raw[o + 3] = 255;
    }
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, size); v.setUint32(4, size);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

await mkdir("static/icons", { recursive: true });
for (const size of [16, 32, 48, 128]) await Bun.write(`static/icons/${size}.png`, png(size));
console.log("Wrote static/icons/{16,32,48,128}.png");
