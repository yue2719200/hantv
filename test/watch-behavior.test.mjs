import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import {RelayManager, RelaySigner} from "../src/relay.mjs";
import {inferDesktopProtocol} from "../scripts/desktop.mjs";
import {readWatchSource} from "../scripts/watch-bundle.mjs";

async function loadWatchHelpers() {
  const [m3u, ranking, snapshot, playback, watch] = await Promise.all([
    readFile("src/m3u.mjs", "utf8"),
    readFile("src/ranking.mjs", "utf8"),
    readFile("sync/snapshot.mjs", "utf8"),
    readFile("sync/playback.mjs", "utf8"),
    readWatchSource(),
  ]);
  const code = [m3u, ranking, snapshot, playback]
    .join("\n")
    .replace(/^import .*;$/gm, "")
    .replace(/^export /gm, "");

  // Extract pure helper functions and run them in a lightweight sandbox without booting full DOM startup.
  const startupMarker = "\nif (guideMode) setupGuide();";
  const body = watch.slice(0, watch.indexOf(startupMarker));
  const elements = new Map();
  const makeNode = id => {
    const node = {
      id,
      value: "",
      textContent: "",
      hidden: false,
      open: false,
      options: [],
      dataset: {},
      style: {},
      className: "",
      title: "",
      firstChild: {textContent: ""},
      classList: {toggle() {}, add() {}, remove() {}, contains: () => false},
      addEventListener() {},
      setAttribute() {},
      replaceChildren() {},
      add() {},
      append() {},
      before() {},
      focus() {},
      scrollIntoView() {},
      querySelector: () => makeNode("sub"),
      querySelectorAll: () => [],
      canPlayType: () => "",
      pause() {},
      load() {},
      removeAttribute() {},
    };
    return node;
  };
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, makeNode(id));
    return elements.get(id);
  };
  const storage = new Map();
  const sandbox = {
    window: {},
    document: {
      documentElement: {lang: "ko", classList: {add() {}, remove() {}}},
      body: {classList: {add() {}, remove() {}, toggle() {}, contains: () => false}},
      getElementById: getEl,
      querySelector: () => makeNode("q"),
      querySelectorAll: () => [],
      addEventListener() {},
      hidden: false,
      createDocumentFragment: () => ({append() {}}),
      createElement: () => makeNode("dyn"),
    },
    localStorage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    location: {search: "", hash: "", protocol: "https:", origin: "https://example.invalid", pathname: "/"},
    innerWidth: 1280,
    devicePixelRatio: 1,
    URL,
    URLSearchParams,
    TextDecoder,
    TextEncoder,
    Uint8Array,
    Map,
    Set,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Boolean,
    JSON,
    Promise,
    Error,
    RegExp,
    Intl,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    requestAnimationFrame: cb => cb(),
    cancelAnimationFrame() {},
    performance: {now: () => 0},
    Option: function Option(text, value) { return {text, value}; },
    AbortController,
    runtime: {},
    seed: {schema: 1, revision: 4, created: 100, channels: []},
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    `const shortHash = v => v; const sources = []; const sourcePolicy = {};\n${code}\n${body}\n` +
    `this.__exports = { selectInitialCatalog, validUrlRules, activeUrlRulesFor, apply, nextUris, hasEncryptedKey, looksLikeMedia, formatDeckQuality, jumpToChannelNumber, inputChannelDigit, setLevels: lvls => { currentLevels = lvls; } };`,
    sandbox,
  );
  return sandbox.__exports;
}

test("selectInitialCatalog 升级新版内置底表自动覆盖旧缓存，但不回退更新的云端表", async () => {
  const {selectInitialCatalog} = await loadWatchHelpers();
  const oldCached = {schema: 1, revision: 4, created: 1000, channels: [{displayName: "Old", replay: false, urls: []}]};
  const newerSeed = {schema: 1, revision: 4, created: 2000, channels: [{displayName: "New", replay: false, urls: []}]};
  const newerCached = {schema: 1, revision: 4, created: 3000, channels: [{displayName: "Cloud", replay: false, urls: []}]};

  const upgraded = selectInitialCatalog(oldCached, newerSeed);
  assert.equal(upgraded.catalog, newerSeed);
  assert.equal(upgraded.upgraded, true);

  const keptCloud = selectInitialCatalog(newerCached, newerSeed);
  assert.equal(keptCloud.catalog, newerCached);
  assert.equal(keptCloud.upgraded, false);
});

test("apply() 校验频道表时支持 urlRules，同时继续拦截非法私网或未授权扩展名", async () => {
  const {apply} = await loadWatchHelpers();
  const baseChannels = Array.from({length: 30}, (_, index) => ({
    displayName: `Channel ${index + 1}`,
    replay: false,
    urls: [index === 0 ? "https://example.invalid/live/kbs1.php" : `https://example.invalid/ch-${index}.m3u8`],
  }));
  // Without urlRules, .php must be rejected
  assert.throws(() => apply({schema: 1, revision: 4, created: 500, channels: baseChannels}), /频道表格式无效/);
  // With matching urlRules, table passes validation
  assert.doesNotThrow(() => apply({
    schema: 1,
    revision: 4,
    created: 600,
    urlRules: [{host: "example.invalid", pathnameSuffix: ".php"}],
    channels: baseChannels,
  }));
  // Malformed urlRules must be rejected
  assert.throws(() => apply({
    schema: 1,
    revision: 4,
    created: 700,
    urlRules: [{host: "example.invalid"}],
    channels: baseChannels,
  }), /频道表格式无效/);
});

test("浏览器媒体嗅探识别 ID3、ADTS 与非 0 偏移 MPEG-TS，且截断清单丢弃残缺末行", async () => {
  const {looksLikeMedia, nextUris} = await loadWatchHelpers();
  // ID3v2
  assert.equal(looksLikeMedia(new Uint8Array([0x49, 0x44, 0x33, 0x04]), 4, "ID3"), true);
  // ADTS AAC
  assert.equal(looksLikeMedia(new Uint8Array([0xff, 0xf1, 0x50, 0x80]), 4, ""), true);
  // MPEG-TS starting at non-zero byte offset 37
  const shiftedTs = new Uint8Array(500);
  shiftedTs[37] = 0x47;
  shiftedTs[37 + 188] = 0x47;
  shiftedTs[37 + 376] = 0x47;
  assert.equal(looksLikeMedia(shiftedTs, shiftedTs.length, ""), true);
  // HTML rejected
  const htmlBytes = new TextEncoder().encode("<!doctype html><html></html>");
  assert.equal(looksLikeMedia(htmlBytes, htmlBytes.length, "<!doctype html><html></html>"), false);

  // Truncated media playlist drops last partial URL and picks latest complete segments
  const truncatedPlaylist = [
    "#EXTM3U",
    "#EXTINF:4,",
    "seg-1.ts",
    "#EXTINF:4,",
    "seg-2.ts",
    "#EXTINF:4,",
    "seg-3.ts",
    "#EXTINF:4,",
    "seg-4-trunc",
  ].join("\n");
  assert.deepEqual([...nextUris(truncatedPlaylist, true)], ["seg-3.ts", "seg-2.ts"]);
});

test("浏览器主清单按清晰度/码率优选前 3 变体且识别 #EXT-X-KEY 加密流", async () => {
  const {nextUris, hasEncryptedKey} = await loadWatchHelpers();
  const master = [
    "#EXTM3U",
    "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360",
    "low.m3u8",
    "#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080",
    "fhd.m3u8",
    "#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720",
    "hd.m3u8",
    "#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480",
    "sd.m3u8",
  ].join("\n");
  assert.deepEqual([...nextUris(master, false)], ["fhd.m3u8", "hd.m3u8", "sd.m3u8"]);

  const encryptedMedia = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXTINF:4,\nseg1.ts\n";
  const clearMedia = "#EXTM3U\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:4,\nseg1.ts\n";
  assert.equal(hasEncryptedKey(encryptedMedia, false), true);
  assert.equal(hasEncryptedKey(clearMedia, false), false);
});

test("desktop.mjs 按扩展名识别协议，不把直连流强行当 HLS", () => {
  assert.equal(inferDesktopProtocol("https://example.invalid/live/ch1.m3u8?token=1"), "hls");
  assert.equal(inferDesktopProtocol("https://example.invalid/live/ch1.ts"), "file");
  assert.equal(inferDesktopProtocol("https://example.invalid/live/ch1.flv?a=1"), "file");
  assert.equal(inferDesktopProtocol("https://example.invalid/live/ch1"), "unknown");
});

test("APK 手势防误触、遥控数字换台与切回前台同步冷却已接线", async () => {
  const watch = await readWatchSource();
  assert.match(watch, /suppressDeckClickUntil/);
  assert.match(watch, /function jumpToChannelNumber/);
  assert.match(watch, /function inputChannelDigit/);
  assert.match(watch, /SYNC_VISIBILITY_COOLDOWN_MS/);
});

test("formatDeckQuality 在同分辨率双码率时显示码率区分", async () => {
  const {formatDeckQuality, setLevels} = await loadWatchHelpers();
  setLevels([
    {id: 1, height: 720, bitrate: 1_500_000},
    {id: 2, height: 720, bitrate: 3_200_000},
    {id: 3, height: 1080, bitrate: 5_000_000},
  ]);
  assert.equal(formatDeckQuality({id: 1, height: 720, bitrate: 1_500_000}), "720p · 1.5M");
  assert.equal(formatDeckQuality({id: 3, height: 1080, bitrate: 5_000_000}), "1080p");
});

test("RelayManager.pruneCookies 清理失效候选并限制单候选 Cookie 数量", () => {
  const manager = new RelayManager({
    dataDir: ".",
    getConfig: () => ({}),
    getCatalog: () => ({channels: []}),
    signer: new RelaySigner("a".repeat(64)),
  });
  const keepStore = manager.cookieStore("keep");
  for (let i = 0; i < 40; i++) {
    keepStore.absorb(`k${i}=v${i}`);
  }
  manager.cookieStore("stale").absorb("old=1");
  assert.equal(keepStore.values.size, 32);
  manager.pruneCookies(["keep"]);
  assert.equal(manager.cookies.has("keep"), true);
  assert.equal(manager.cookies.has("stale"), false);
});
