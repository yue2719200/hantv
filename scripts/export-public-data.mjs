#!/usr/bin/env node
import {mkdir, readFile, writeFile} from "node:fs/promises";
import path from "node:path";

const source = path.resolve("android/app/src/main/assets/channels.json");
const target = path.resolve("public-data/channels.json");
const data = JSON.parse(await readFile(source, "utf8"));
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
