// 读 PNG 像素：node .smoke/px.mjs <file> <x> <y> [x2 y2 ...]
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const [, , file, ...coords] = process.argv;
const buf = readFileSync(file);
let p = 8;
let w = 0, h = 0, depth = 0, ctype = 0;
const idat = [];
while (p < buf.length) {
  const len = buf.readUInt32BE(p);
  const type = buf.toString('ascii', p + 4, p + 8);
  const data = buf.subarray(p + 8, p + 8 + len);
  if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; }
  else if (type === 'IDAT') idat.push(data);
  p += 12 + len;
}
const bpp = ctype === 6 ? 4 : ctype === 2 ? 3 : null;
if (!bpp || depth !== 8) throw new Error(`不支持的 PNG 格式 ctype=${ctype} depth=${depth}`);
const raw = inflateSync(Buffer.concat(idat));
const stride = w * bpp;
const px = Buffer.alloc(h * stride);
for (let y = 0; y < h; y++) {
  const f = raw[y * (stride + 1)];
  const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
  for (let x = 0; x < stride; x++) {
    const a = x >= bpp ? px[y * stride + x - bpp] : 0;
    const b = y > 0 ? px[(y - 1) * stride + x] : 0;
    const c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
    let v = row[x];
    if (f === 1) v += a;
    else if (f === 2) v += b;
    else if (f === 3) v += (a + b) >> 1;
    else if (f === 4) {
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
    px[y * stride + x] = v & 255;
  }
}
console.log(`${file}  ${w}x${h}`);
for (let i = 0; i + 1 < coords.length; i += 2) {
  const x = Number(coords[i]), y = Number(coords[i + 1]);
  const o = y * stride + x * bpp;
  console.log(`  (${x},${y}) = rgb(${px[o]},${px[o + 1]},${px[o + 2]})`);
}
