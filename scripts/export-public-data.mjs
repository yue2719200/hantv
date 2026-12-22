#!/usr/bin/env node
import {mkdir, readFile, writeFile} from "node:fs/promises";
import path from "node:path";

const sourceCandidates = [
  path.resolve("work/public-channels.json"),
  path.resolve("public-data/channels.json"),
];
let raw;
for (const candidate of sourceCandidates) {
  try {
    raw = await readFile(candidate, "utf8");
    break;
  } catch {}
}
if (!raw) throw new Error("缺少脱敏频道表；请先运行 node scripts/build-sync.mjs --seed");
const target = path.resolve("public-data/channels.json");
const data = JSON.parse(raw);
if (Object.prototype.hasOwnProperty.call(data, "urlRules")) {
  throw new Error("公开底表不得携带本地 urlRules");
}
let urls = 0;
for (const channel of data.channels || []) {
  for (const raw of channel.urls || []) {
    const address = new URL(raw);
    if (!/^https?:$/.test(address.protocol) || address.username || address.password ||
        address.search || address.hash) {
      throw new Error("公开底表出现查询参数、凭据或不安全协议");
    }
    urls++;
  }
}
await mkdir(path.dirname(target), {recursive:true});
await writeFile(target, JSON.stringify(data, null, 2) + "\n");
console.log(`Public channel data: ${data.channels.length} channels, ${urls} sanitized URLs`);
