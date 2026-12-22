import {mkdir, readFile, writeFile} from "node:fs/promises";
import {snapshot} from "../sync/snapshot.mjs";
import {loadBuildSources, loadSourcePolicy} from "./local-sources.mjs";

const replaceOnce = (source, marker, value, label) => {
  const index = source.indexOf(marker);
  if (index < 0) throw new Error(`私人构建标记缺失：${label} (${marker})`);
  if (source.indexOf(marker, index + marker.length) >= 0) throw new Error(`私人构建标记重复：${label}`);
  return source.slice(0, index) + value + source.slice(index + marker.length);
};
const jsValue = value => JSON.stringify(value)
  .replace(/</g, "\\u003c")
  .replace(/\u2028/g, "\\u2028")
  .replace(/\u2029/g, "\\u2029");

const settingsPath = process.argv[2];
if (!settingsPath) throw new Error("用法：node scripts/build-private.mjs <私人配置 JSON>");
const settings = JSON.parse(await readFile(settingsPath, "utf8"));
if (!/^https:\/\/[a-z0-9.-]+$/.test(settings.host) ||
    !/^[a-f0-9]{24}$/.test(settings.code) ||
    !/^[a-f0-9]{64}$/.test(settings.token)) {
  throw new Error("私人配置格式无效");
}
const owner = {host:settings.host, code:settings.code, token:settings.token};

const sources = await loadBuildSources();
const sourcePolicy = await loadSourcePolicy();
if (!sources.length) throw new Error("未找到本地播放列表源；请先配置 data/source-presets.json 或 data/config.json");
const lists = await Promise.all(sources.map(source =>
  readFile("data/sources/" + source.id + ".m3u", "utf8")));
const privatePolicy = {
  ...sourcePolicy,
  sourceIds: sources.map(source => source.id),
};
const local = snapshot(lists, 0, false, privatePolicy);
const localSeed = {...local, created: Date.now()};
const sourceUrls = sources.map(source => source.url);
if (local.channels.length < 30) throw new Error("本地频道表数量异常，已停止私人构建");

let home = await readFile("outputs/TV.html", "utf8");
home = replaceOnce(home, "/*SOURCES*/[]", jsValue(sourceUrls), "私人源列表");
home = replaceOnce(home, "/*POLICY*/{}", jsValue(privatePolicy), "私人源策略");
home = replaceOnce(home, "/*RUNTIME*/{}", jsValue({owner}), "私人运行时配置");
const seedStart = home.indexOf("const seed = ");
const seedEnd = seedStart < 0 ? -1 : home.indexOf("\n", seedStart);
if (seedStart < 0 || seedEnd < 0 || !home.slice(seedStart, seedEnd).endsWith(";")) {
  throw new Error("私人构建标记缺失：内置频道表");
}
home = home.slice(0, seedStart) + "const seed = " + jsValue(localSeed) + ";" + home.slice(seedEnd);
if (!home.includes('id="showKey"') && !home.includes('configureOwner()')) {
  throw new Error("播放器未启用私人模式入口");
}
await writeFile("outputs/TV-Home.html", home);
await mkdir("android/app/src/local/assets", {recursive:true});
await writeFile("android/app/src/local/assets/app-local.html", home);
await mkdir("work", {recursive:true});
await writeFile(
  "work/local-channels.json",
  JSON.stringify(localSeed),
);

let privateSync = await readFile("outputs/TV-Sync.html", "utf8");
privateSync = replaceOnce(privateSync, "/*SOURCES*/[]", jsValue(sourceUrls), "私人同步页源列表");
privateSync = replaceOnce(privateSync, "/*POLICY*/{}", jsValue(privatePolicy), "私人同步页策略");
privateSync = replaceOnce(privateSync, "/*PRIVATE_CONFIG*/null", jsValue(owner), "私人同步配置");
await writeFile("outputs/TV-Private-Sync.html", privateSync);

console.log(`Private files rebuilt: ${local.channels.length} channels, TV-Home.html, TV-Private-Sync.html and local APK seed`);
