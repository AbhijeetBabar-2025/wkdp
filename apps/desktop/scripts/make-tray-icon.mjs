// Writes the menu-bar template icon (black shapes on transparent; macOS tints it). Run once; the PNGs are committed.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };

// A briefcase with an upward tick: distance-based shapes, 4x4 supersampled for smooth edges.
function alphaAt(x, y) {
  const inRect = (x0, y0, x1, y1) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const body = inRect(1.5, 5, 14.5, 14) && !inRect(3, 6.5, 13, 12.5);
  const handle = inRect(5.5, 2.5, 10.5, 5) && !inRect(7, 4, 9, 5);
  const d = (px, py, ax, ay, bx, by) => { const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2))); return Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay))); };
  const tick = Math.min(d(x, y, 5, 9.5, 7.2, 11.2), d(x, y, 7.2, 11.2, 11, 7.8)) < 0.85;
  return body || handle || tick ? 1 : 0;
}

function png(size) {
  const s = size / 16, rows = [];
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let px = 0; px < size; px++) {
      let a = 0;
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) a += alphaAt((px + (sx + 0.5) / 4) / s, (py + (sy + 0.5) / 4) / s);
      row[1 + px * 4 + 3] = Math.round((a / 16) * 255);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

const out = path.join(import.meta.dirname, "..", "assets");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "trayTemplate.png"), png(16));
fs.writeFileSync(path.join(out, "trayTemplate@2x.png"), png(32));
console.log("wrote", out);
