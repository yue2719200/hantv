import test from "node:test";
import assert from "node:assert/strict";
import {
  buildM3u,
  cleanChannelName,
  dedupeEntries,
  groupEntries,
  parseM3u,
} from "../src/m3u.mjs";
import { applyProbeResults, buildCatalog, scoreProbe } from "../src/catalog.mjs";

test("EXTINF 属性与频道名均可带逗号", () => {
  const [entry] = parseM3u('#EXTINF:-1 http-user-agent="A,B",News, KR\nhttps://example.org/live.m3u8');
  assert.equal(entry.rawName, "News, KR");
});
import {
  chooseVariant,
  extractHlsInfo,
  rewriteHlsManifest,
} from "../src/hls.mjs";

test("清理清晰度、地区与备用标记，同时保留子频道差异", () => {
  assert.equal(cleanChannelName("MBC HD"), "MBC");
  assert.equal(cleanChannelName("MBC TV (1080p)"), "MBC TV");
  assert.equal(cleanChannelName("[KR] SBS 高清"), "SBS");
  assert.equal(cleanChannelName("MBC Chungbuk"), "MBC Chungbuk");
  assert.equal(cleanChannelName("MBC Drama"), "MBC Drama");
  assert.equal(cleanChannelName("SBS Sports+"), "SBS Sports+");
});

test("解析 M3U，合并同名平替线路，但拆分地方台和子频道", () => {
  const m3u = `#EXTM3U
#EXTINF:-1 tvg-id="MBC.kr" tvg-name="MBC" group-title="韩国",MBC HD
https://example.com/mbc-a.m3u8
#EXTINF:-1 tvg-id="MBC.kr" tvg-name="MBC TV" group-title="韩国",MBC TV
https://example.com/mbc-b.m3u8?utm_source=test
#EXTINF:-1 tvg-id="MBCChungbuk.kr" tvg-name="MBC Chungbuk" group-title="韩国",MBC Chungbuk
https://example.com/mbc-chungbuk.m3u8
#EXTINF:-1 tvg-id="MBCDrama.kr" tvg-name="MBC Drama" group-title="韩国",MBC Drama
https://example.com/mbc-drama.m3u8
#EXTINF:-1 tvg-id="SBS.kr" tvg-name="SBS",SBS
https://example.com/sbs-a.m3u8
#EXTINF:-1 tvg-id="SBS.kr" tvg-name="SBS",SBS
https://example.com/sbs-b.m3u8
`;
  const entries = parseM3u(m3u, { id: "fixture", name: "测试源" });
  assert.equal(entries.length, 6);
  const unique = dedupeEntries(entries);
  assert.equal(unique.length, 6);
  const groups = groupEntries(unique);
  const names = groups.map((group) => group[0].nameKey).sort();
  assert.deepEqual(names, ["mbc", "mbcchungbuk", "mbcdrama", "sbs"]);
  const mbc = groups.find((group) => group[0].nameKey === "mbc");
  assert.equal(mbc.length, 2);
  const sbs = groups.find((group) => group[0].nameKey === "sbs");
  assert.equal(sbs.length, 2);
});

test("同一 URL 被不同频道名引用时保留冲突标记", () => {
  const entries = parseM3u(
    `#EXTM3U
#EXTINF:-1 tvg-id="MBCChungbuk.kr",MBC Chungbuk
https://example.com/shared.m3u8
#EXTINF:-1 tvg-id="MBC.kr",MBC
https://example.com/shared.m3u8
`,
    { id: "fixture", name: "测试源" },
  );
  const unique = dedupeEntries(entries);
  assert.equal(unique.length, 1);
  assert.equal(unique[0].identityConflict, true);
  assert.deepEqual(unique[0].conflictingNames.sort(), ["MBC", "MBC Chungbuk"]);
  assert.equal(unique[0].sourceIds.length, 1);
});

test("跨源完全相同的 URL 会合并来源信息", () => {
  const entries = [
    ...parseM3u(
      `#EXTM3U
#EXTINF:-1 tvg-id="SBS.kr",SBS
https://example.com/shared.m3u8
`,
      { id: "source-a", name: "源 A" },
    ),
    ...parseM3u(
      `#EXTM3U
#EXTINF:-1 tvg-id="SBS.kr",SBS
https://example.com/shared.m3u8
`,
      { id: "source-b", name: "源 B" },
    ),
  ];
  const unique = dedupeEntries(entries);
  assert.equal(unique.length, 1);
  assert.equal(unique[0].sourceName, "源 A + 源 B");
  assert.deepEqual(unique[0].sourceIds.sort(), ["source-a", "source-b"]);
});

test("身份冲突线路在同等可播质量下会被降权", () => {
  const probe = {
    status: "verified",
    ttfbMs: 1000,
    protocol: "hls",
    resolution: "720p",
    httpStatus: 200,
  };
  assert.ok(scoreProbe(probe) - scoreProbe(probe, { identityConflict: true }) >= 700);
});

test("目录优先选择身份明确的线路", () => {
  const entries = dedupeEntries(
    parseM3u(
      `#EXTM3U
#EXTINF:-1,MBC
https://example.com/ambiguous.m3u8
#EXTINF:-1,MBC Chungbuk
https://example.com/ambiguous.m3u8
#EXTINF:-1,MBC
https://example.com/clear.m3u8
`,
      { id: "fixture", name: "fixture" },
    ),
  );
  const catalog = buildCatalog({
    entries,
    sources: [],
    probedAt: new Date().toISOString(),
  });
  const channel = catalog.channels.find((item) => item.displayName === "MBC");
  assert.ok(channel);
  assert.equal(channel.candidates.length, 2);
  const ambiguous = channel.candidates.find((candidate) => candidate.identityConflict);
  const clear = channel.candidates.find((candidate) => !candidate.identityConflict);
  assert.ok(ambiguous);
  assert.ok(clear);
  assert.equal(ambiguous.conflictingNames.includes("MBC Chungbuk"), true);
  const results = new Map(
    channel.candidates.map((candidate) => [
      candidate.id,
      {
        status: "verified",
        ttfbMs: 1000,
        protocol: "hls",
        resolution: "720p",
        httpStatus: 200,
      },
    ]),
  );
  const probed = applyProbeResults(catalog, results);
  const probedChannel = probed.channels.find((item) => item.displayName === "MBC");
  assert.equal(probedChannel.bestCandidateId, clear.id);
  assert.equal(probedChannel.candidates[0].id, clear.id);
});

test("解析和重写 HLS 主清单 URI", () => {
  const master = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Korean",URI="audio.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"
720p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5200000,RESOLUTION=1920x1080
1080p/index.m3u8
`;
  const info = extractHlsInfo(master, "https://cdn.example.com/live/master.m3u8");
  assert.equal(info.isMaster, true);
  assert.equal(info.variants.length, 2);
  assert.equal(chooseVariant(info, 1)[0].resolution, "1920x1080");
  assert.deepEqual(
    info.media.map((item) => item.uri),
    ["https://cdn.example.com/live/audio.m3u8"],
  );
  const rewritten = rewriteHlsManifest(
    master,
    "https://cdn.example.com/live/master.m3u8",
    (url) => `https://hub.local/relay/id/r?u=${encodeURIComponent(url)}`,
  );
  assert.match(rewritten, /URI="https:\/\/hub\.local\/relay\/id\/r\?u=/);
  assert.match(rewritten, /https:\/\/hub\.local\/relay\/id\/r\?u=https%3A%2F%2Fcdn\.example\.com%2Flive%2F1080p%2Findex\.m3u8/);
});

test("生成给 TiviMate 等播放器使用的整洁 M3U", () => {
  const entries = parseM3u(
    `#EXTM3U
#EXTINF:-1 tvg-id="MBC.kr",MBC
https://example.com/mbc.m3u8
#EXTINF:-1 tvg-id="SBS.kr",SBS
https://example.com/sbs.m3u8
`,
    { id: "fixture", name: "测试源" },
  );
  const catalog = buildCatalog({
    entries,
    sources: [{ id: "fixture", name: "测试源", enabled: true, status: { state: "ok" } }],
  });
  const mbc = catalog.channels.find((channel) => channel.name === "mbc");
  mbc.candidates[0].probe = { status: "verified", protocol: "hls", resolution: "720p", ttfbMs: 200 };
  const exported = buildM3u(catalog.channels, { baseUrl: "http://hub.local:8787" });
  assert.equal(exported.written, 1);
  assert.match(exported.content, /,MBC/);
  assert.match(exported.content, /http:\/\/hub\.local:8787\/relay\//);
  assert.doesNotMatch(exported.content, /,SBS/);
});

test("默认 M3U 导出跳过身份冲突线路，显式 all 模式才保留", () => {
  const entries = dedupeEntries(
    parseM3u(
      `#EXTM3U
#EXTINF:-1,MBC
https://example.com/shared.m3u8
#EXTINF:-1,MBC Chungbuk
https://example.com/shared.m3u8
`,
      { id: "fixture", name: "测试源" },
    ),
  );
  const catalog = buildCatalog({
    entries,
    sources: [{ id: "fixture", name: "测试源", enabled: true, status: { state: "ok" } }],
  });
  const channel = catalog.channels[0];
  channel.candidates[0].probe = {
    status: "verified",
    protocol: "hls",
    resolution: "720p",
    ttfbMs: 200,
  };
  const safeExport = buildM3u(catalog.channels, { baseUrl: "http://hub.local:8787" });
  assert.equal(safeExport.written, 0);
  assert.doesNotMatch(safeExport.content, /\/relay\//);
  const allExport = buildM3u(catalog.channels, {
    baseUrl: "http://hub.local:8787",
    includeAll: true,
  });
  assert.equal(allExport.written, 1);
  assert.match(allExport.content, /\/relay\//);
});
