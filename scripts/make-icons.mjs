import {mkdir, writeFile} from "node:fs/promises";
import {deflateSync} from "node:zlib";

const crcTable = Array.from({length:256}, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

function png(size, pixels) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let row = 0; row < size; row++) {
    const offset = row * (size * 4 + 1);
    raw[offset] = 0;
    pixels.copy(raw, offset + 1, row * size * 4, (row + 1) * size * 4);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, {level:9})),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function roundedRect(x, y, left, top, right, bottom, radius) {
  const nearestX = Math.max(left + radius, Math.min(right - radius, x));
  const nearestY = Math.max(top + radius, Math.min(bottom - radius, y));
  return Math.hypot(x - nearestX, y - nearestY) <= radius;
}

function insideTriangle(x, y, ax, ay, bx, by, cx, cy) {
  const first = (ax - x) * (by - y) - (bx - x) * (ay - y);
  const second = (bx - x) * (cy - y) - (cx - x) * (by - y);
  const third = (cx - x) * (ay - y) - (ax - x) * (cy - y);
  return !((first < 0 || second < 0 || third < 0) && (first > 0 || second > 0 || third > 0));
}

const ink = [15, 23, 29, 255];
const bone = [244, 240, 232, 255];
const coral = [255, 122, 86, 255];
const mint = [86, 214, 162, 255];

function colorAt(x, y) {
  if (!roundedRect(x, y, 0.025, 0.025, 0.975, 0.975, 0.225)) return [0, 0, 0, 0];
  if (roundedRect(x, y, 0.218, 0.226, 0.337, 0.774, 0.059)
      || roundedRect(x, y, 0.663, 0.226, 0.782, 0.774, 0.059)) return bone;
  if (insideTriangle(x, y, 0.405, 0.356, 0.405, 0.644, 0.652, 0.5)) return coral;
  if (Math.hypot(x - 0.795, y - 0.188) <= 0.044) return mint;
  return ink;
}

function render(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const samples = 3;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0, 0];
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const color = colorAt((x + (sx + 0.5) / samples) / size, (y + (sy + 0.5) / samples) / size);
          for (let channel = 0; channel < 4; channel++) sum[channel] += color[channel];
        }
      }
      const offset = (y * size + x) * 4;
      for (let channel = 0; channel < 4; channel++) {
        pixels[offset + channel] = Math.round(sum[channel] / (samples * samples));
      }
    }
  }
  return png(size, pixels);
}

const targets = [
  ["sync/icon-192.png", 192],
  ["sync/icon-512.png", 512],
  ["public/icons/icon-192.png", 192],
  ["public/icons/icon-512.png", 512],
  ["android/app/src/main/res/drawable/ic_launcher.png", 512],
];
await mkdir("sync", {recursive:true});
await mkdir("public/icons", {recursive:true});
for (const [target, size] of targets) {
  await writeFile(target, render(size));
  console.log(`HanTV icon written: ${target} (${size}x${size})`);
}
