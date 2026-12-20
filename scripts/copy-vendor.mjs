import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "public", "vendor");
await fs.mkdir(target, { recursive: true });

const copies = [
  ["node_modules/hls.js/dist/hls.min.js", "hls.min.js"],
  ["node_modules/mpegts.js/dist/mpegts.js", "mpegts.min.js"],
  ["node_modules/hls.js/LICENSE", "LICENSE.hls.js.txt"],
  ["node_modules/mpegts.js/LICENSE", "LICENSE.mpegts.js.txt"],
];

for (const [sourceRelative, targetName] of copies) {
  const source = path.join(root, sourceRelative);
  const destination = path.join(target, targetName);
  await fs.copyFile(source, destination);
}

const metadata = {
  hlsJs: "1.7.5",
  hlsLicense: "Apache-2.0",
  mpegtsJs: "1.8.2",
  mpegtsLicense: "Apache-2.0",
  copiedAt: new Date().toISOString(),
};
await fs.writeFile(
  path.join(target, "VENDOR.json"),
  `${JSON.stringify(metadata, null, 2)}\n`,
  "utf8",
);

console.log(`Copied ${copies.length} vendor files to ${target}`);
