import {readFile, writeFile, mkdir, copyFile} from "node:fs/promises";
import {snapshot} from "../sync/snapshot.mjs";
import {loadBuildSources, loadSourcePolicy} from "./local-sources.mjs";
import {readWatchSource} from "./watch-bundle.mjs";

const read = file => readFile(file, "utf8");
const replaceOnce = (source, marker, value, label) => {
  const index = source.indexOf(marker);
  if (index < 0) throw new Error(`构建标记缺失：${label} (${marker})`);
  if (source.indexOf(marker, index + marker.length) >= 0) throw new Error(`构建标记重复：${label}`);
  return source.slice(0, index) + value + source.slice(index + marker.length);
};

const args = new Set(process.argv.slice(2));
const demoMode = args.has("--demo");
const seedMode = args.has("--seed");
if (demoMode && seedMode) throw new Error("--demo 与 --seed 不能同时使用");
const buildSources = demoMode ? [] : await loadBuildSources();
const sourcePolicy = demoMode ? {} : await loadSourcePolicy();
const snapshotOptions = {
  ...sourcePolicy,
  sourceIds: buildSources.map(source => source.id),
};
if (seedMode && !buildSources.length) {
  throw new Error("未找到本地播放列表源；请先配置 data/source-presets.json 或 data/config.json");
}

const demoSeed = () => ({
  schema: 1,
  revision: 4,
  created: 0,
  channels: Array.from({length:32}, (_, index) => ({
    displayName: `Demo ${String(index + 1).padStart(2, "0")}`,
    replay: false,
    urls: [`https://example.invalid/demo-${String(index + 1).padStart(2, "0")}.m3u8`],
  })),
});

const version = JSON.parse(await read("package.json")).version;
const modules = await Promise.all(
  ["src/m3u.mjs", "src/ranking.mjs", "sync/snapshot.mjs", "sync/playback.mjs"].map(read),
);
const code = modules.join("\n").replace(/^import .*;$/gm, "").replace(/^export /gm, "");
// Public artifacts never embed local playlist URLs or private source policies.
const bundle = "const shortHash = value => value; const sources = /*SOURCES*/[]; const sourcePolicy = /*POLICY*/{};\n" + code;

const syncPage = replaceOnce(await read("sync/page.html"), "/*BUNDLE*/", bundle, "同步页 bundle");
await mkdir("outputs", {recursive:true});
await writeFile("outputs/TV-Sync.html", syncPage);

let seed;
if (demoMode) {
  seed = JSON.stringify(demoSeed());
} else if (seedMode) {
  const lists = await Promise.all(buildSources.map(source => read("data/sources/" + source.id + ".m3u")));
  const data = snapshot(lists, 0, true, snapshotOptions);
  seed = JSON.stringify(data);
  await mkdir("work", {recursive:true});
  await writeFile("work/public-channels.json", seed);
  console.log(data.channels.length, data.channels.slice(0, 12).map(item => item.displayName));
} else {
  try {
    seed = await read("work/public-channels.json");
  } catch {
    try {
      seed = await read("public-data/channels.json");
    } catch {
      throw new Error("缺少内置频道表；本地构建请使用 --seed，演示或 CI 请使用 --demo");
    }
  }
}
await mkdir("android/app/src/public/assets", {recursive:true});

const library = await read("public/vendor/hls.min.js");
const watch = await readWatchSource();
let page = await read("sync/watch.html");
page = replaceOnce(page, "/*HLS*/", library.replace(/<\/script/gi, "<\\/script") + "\n", "hls.js");
page = replaceOnce(page, "/*BUNDLE*/", bundle, "播放器 bundle");
page = replaceOnce(page, "/*WATCH*/", watch, "播放器脚本");
page = replaceOnce(page, "/*SEED*/null", seed.replace(/</g, "\\u003c"), "内置频道表");
if (!page.includes("const runtime = /*RUNTIME*/{};")) throw new Error("构建标记缺失：运行时配置");
await writeFile("outputs/TV.html", page);
await writeFile("android/app/src/public/assets/app-public.html", page);

await mkdir("work/site", {recursive:true});
let sitePage = replaceOnce(
  page,
  "</head>",
  '  <link rel="manifest" href="/manifest.webmanifest">\n' +
  '  <link rel="icon" type="image/png" href="/icon-192.png">\n' +
  '  <link rel="apple-touch-icon" href="/icon-192.png">\n' +
  "</head>",
  "站点 head",
);
sitePage = replaceOnce(
  sitePage,
  "</body>",
  '<script>if("serviceWorker" in navigator && location.protocol==="https:"){' +
  'addEventListener("load",()=>navigator.serviceWorker.register("/sw.js").catch(()=>{}))}</script>\n</body>',
  "站点 Service Worker",
);
await writeFile("work/site/index.html", sitePage);
await copyFile("public/vendor/LICENSE.hls.js.txt", "work/site/LICENSE.hls.js.txt");
await copyFile("sync/site-manifest.webmanifest", "work/site/manifest.webmanifest");
await writeFile(
  "work/site/sw.js",
  replaceOnce(await read("sync/site-sw.js"), '"__VERSION__"', JSON.stringify(version), "Service Worker 版本"),
);
await copyFile("sync/icon-192.png", "work/site/icon-192.png");
await copyFile("sync/icon-512.png", "work/site/icon-512.png");
console.log(`Built TV.html, TV-Sync.html and work/site (${version})`);
