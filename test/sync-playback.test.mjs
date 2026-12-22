import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {readWatchSource} from "../scripts/watch-bundle.mjs";
import {
  bestPlaylistUri,
  isLegacyPlaybackReason,
  nativePlaybackErrorText,
  playbackErrorText,
  resolvePlaybackSource,
} from "../sync/playback.mjs";

const reply = (url, status, text) => ({
  ok: status >= 200 && status < 300,
  status,
  url,
  text: async () => text,
});

test("nested master playlist is flattened before Hls.js loads it", async () => {
  const root = "https://example.test/root.m3u8";
  const nested = "http://example.test/nested.m3u8";
  const media = "http://example.test/media.m3u8";
  const responses = new Map([
    [root, reply(root, 200, "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n"+nested)],
    [nested, reply(nested, 200, "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2\n"+media)],
    [media, reply(media, 200, "#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nseg.ts")],
  ]);
  const result = await resolvePlaybackSource(root, {
    fetchImpl: async url => responses.get(url),
  });
  assert.deepEqual(result, {url: nested});
});

test("ordinary multi-quality master stays with Hls.js", async () => {
  const root = "https://example.test/root.m3u8";
  const low = "https://example.test/low.m3u8";
  const high = "https://example.test/high.m3u8";
  const rootText =
    "#EXTM3U\n"+
    "#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360\n"+low+"\n"+
    "#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720\n"+high;
  const responses = new Map([
    [root, reply(root, 200, rootText)],
    [high, reply(high, 200, "#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nseg.ts")],
  ]);
  assert.equal(bestPlaylistUri(rootText), high);
  const result = await resolvePlaybackSource(root, {
    fetchImpl: async url => responses.get(url),
  });
  assert.deepEqual(result, {url: root});
});

test("playback errors keep upstream status separate from format errors", async () => {
  assert.equal(playbackErrorText({
    type: "networkError",
    details: "manifestLoadError",
    response: {code: 404},
  }), "HTTP 404");
  assert.equal(playbackErrorText({type: "networkError", details: "levelLoadError"}), "网络请求失败（跨域或连接受限）");
  assert.equal(playbackErrorText({type: "parsingError", details: "manifestParsingError"}), "清单格式无效");
  assert.equal(playbackErrorText({type: "mediaError", details: "bufferAppendError"}), "视频解码或播放失败");
  assert.notEqual(nativePlaybackErrorText(4), "格式不支持");
});

test("bestPlaylistUri parses comma-prefixed BANDWIDTH attributes without RESOLUTION", () => {
  const master =
    "#EXTM3U\n" +
    "#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=900000\nhttps://example.test/low.m3u8\n" +
    "#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=3200000\nhttps://example.test/high.m3u8\n";
  assert.equal(bestPlaylistUri(master), "https://example.test/high.m3u8");
});

test("unknown playback health is discarded instead of preserving a false format error", async () => {
  assert.equal(isLegacyPlaybackReason("格式不支持"), true);
  assert.equal(isLegacyPlaybackReason("HTTP 404"), false);
  const [watch, playback] = await Promise.all([
    readWatchSource(),
    readFile("sync/playback.mjs", "utf8"),
  ]);
  assert.match(watch, /isLegacyPlaybackReason\(record\.reason\)\) continue/);
  assert.match(playback, /return "HTTP " \+ responseCode/);
});

test("Hls.js is preferred over browser native HLS and reports structured errors", async () => {
  const watch = await readWatchSource();
  const hlsIndex = watch.indexOf("if (window.Hls && Hls.isSupported())");
  const nativeIndex = watch.indexOf("} else if (nativeHls)");
  assert.ok(hlsIndex >= 0 && nativeIndex > hlsIndex);
  assert.match(watch, /resolvePlaybackSource\(sourceUrl/);
  assert.match(watch, /progressive:true/);
  assert.match(watch, /fail\(playbackErrorText\(data\)\)/);
  assert.doesNotMatch(watch, /返回 "格式不支持"/);
});
