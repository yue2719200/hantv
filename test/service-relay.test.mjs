import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/server.mjs";

const segment = Buffer.alloc(4096);
test("检测期间连续保存设置，结束后按最后的配置刷新一次", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "iptv-settings-"));
  const app = await createApp({ dataDir, autoRefresh: false, scheduler: false });
  const service = app.service;
  try {
    const intervals = [];
    service.doRefresh = async () => intervals.push(service.getConfig().probe.intervalMinutes);
    let finish;
    const pending = new Promise((resolve) => { finish = resolve; });
    service.probePromise = pending.finally(() => { service.probePromise = null; });
    await service.updateSettings({ probe: { intervalMinutes: 16 } });
    await service.updateSettings({ probe: { intervalMinutes: 17 } });
    assert.deepEqual(intervals, []);
    finish();
    await service.probePromise;
    await service.refreshPromise;
    assert.deepEqual(intervals, [17]);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

segment[0] = 0x47;
segment[188] = 0x47;

async function startUpstream() {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, `http://${request.headers.host}`);
    if (url.pathname === "/source.m3u") {
      const origin = `http://${request.headers.host}`;
      response.writeHead(200, { "Content-Type": "audio/x-mpegurl" });
      response.end(`#EXTM3U
#EXTINF:-1 tvg-id="MBC.kr" tvg-name="MBC",MBC HD
${origin}/mbc/master.m3u8
#EXTINF:-1 tvg-id="MBC.kr" tvg-name="MBC",MBC backup
${origin}/offline.m3u8
#EXTINF:-1 tvg-id="SBS.kr" tvg-name="SBS",SBS
${origin}/offline-sbs.m3u8
`);
      return;
    }
    if (url.pathname === "/mbc/master.m3u8") {
      response.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
      response.end(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720
media.m3u8
`);
      return;
    }
    if (url.pathname === "/mbc/media.m3u8") {
      response.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
      response.end(`#EXTM3U
#EXT-X-TARGETDURATION:4
#EXTINF:4,
seg000.ts
`);
      return;
    }
    if (url.pathname === "/mbc/seg000.ts") {
      response.writeHead(206, {
        "Content-Type": "video/mp2t",
        "Content-Length": segment.length,
        "Content-Range": `bytes 0-${segment.length - 1}/${segment.length}`,
      });
      response.end(segment);
      return;
    }
    if (url.pathname.startsWith("/offline")) {
      response.writeHead(404);
      response.end("offline");
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

test("服务端集成：代理更新、去重探测、公开目录、M3U 导出与 HLS 中继", async () => {
  const upstream = await startUpstream();
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "yuauxuan-test-"));
  const app = await createApp({ dataDir, autoRefresh: false, scheduler: false });
  try {
    await app.service.updateSettings({
      sources: [
        {
          id: "fixture",
          name: "本地测试源",
          url: `${upstream.origin}/source.m3u`,
          enabled: true,
        },
      ],
      fetch: { timeoutMs: 4000, refreshMinutes: 30 },
      probe: { concurrency: 3, timeoutMs: 4000, intervalMinutes: 15 },
      security: { allowPrivateUrls: true },
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const base = `http://127.0.0.1:${app.server.address().port}`;

    const result = await app.service.refreshNow({ runProbe: true });
    assert.equal(result.started, true);
    assert.equal(result.completed.state, "idle");

    const catalogResponse = await fetch(`${base}/api/catalog`);
    assert.equal(catalogResponse.status, 200);
    const catalog = await catalogResponse.json();
    assert.equal(catalog.channels.length, 2);
    const mbc = catalog.channels.find((channel) => channel.displayName === "MBC");
    assert.ok(mbc);
    assert.equal(mbc.candidates.length, 2);
    assert.equal(mbc.bestStatus, "verified");
    assert.equal(mbc.candidates[0].probe.protocol, "hls");
    assert.equal(mbc.candidates[0].probe.resolution, "720p");
    assert.equal(Object.hasOwn(mbc.candidates[0], "url"), false);
    assert.equal(Object.hasOwn(mbc.candidates[0], "headers"), false);
    const offlineSbs = catalog.channels.find((channel) => channel.displayName === "SBS");
    assert.equal(offlineSbs.bestStatus, "offline");

    const playlistResponse = await fetch(`${base}/playlist.m3u`);
    const playlist = await playlistResponse.text();
    assert.match(playlist, /,MBC/);
    assert.doesNotMatch(playlist, /,SBS/);
    assert.match(playlist, new RegExp(`${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/relay/`));

    const masterResponse = await fetch(`${base}${mbc.candidates[0].playPath}`);
    assert.equal(masterResponse.status, 200);
    const master = await masterResponse.text();
    const rewrittenVariant = master
      .split(/\r?\n/)
      .find((line) => line.startsWith("/relay/"));
    assert.ok(rewrittenVariant);
    const variantUrl = new URL(rewrittenVariant, base);
    assert.deepEqual([...variantUrl.searchParams.keys()], ["t"]);
    assert.ok(variantUrl.searchParams.get("t").length > 40);
    assert.equal(rewrittenVariant.includes("master.m3u8"), false);

    const mediaResponse = await fetch(variantUrl);
    assert.equal(mediaResponse.status, 200);
    const media = await mediaResponse.text();
    const rewrittenSegment = media
      .split(/\r?\n/)
      .find((line) => line.startsWith("/relay/"));
    assert.ok(rewrittenSegment);
    const segmentUrl = new URL(rewrittenSegment, base);
    assert.deepEqual([...segmentUrl.searchParams.keys()], ["t"]);
    assert.equal(rewrittenSegment.includes("seg000.ts"), false);
    const segmentResponse = await fetch(segmentUrl);
    assert.equal(segmentResponse.status, 206);
    const bytes = Buffer.from(await segmentResponse.arrayBuffer());
    assert.equal(bytes.length, segment.length);
    assert.equal(bytes[0], 0x47);

    const tampered = new URL(rewrittenSegment, base);
    const originalToken = tampered.searchParams.get("t");
    tampered.searchParams.set(
      "t",
      `${originalToken[0] === "A" ? "B" : "A"}${originalToken.slice(1)}`,
    );
    const tamperedResponse = await fetch(tampered);
    assert.equal(tamperedResponse.status, 403);

    const crossCandidate = new URL(rewrittenSegment, base);
    const wrongCandidatePath = crossCandidate.pathname.replace(
      /\/relay\/[^/]+\/r/,
      `/relay/${mbc.candidates[1].id}/r`,
    );
    const crossCandidateResponse = await fetch(
      new URL(`${wrongCandidatePath}${crossCandidate.search}`, base),
    );
    assert.equal(crossCandidateResponse.status, 403);

    const legacyToken = new URL(rewrittenSegment, base);
    legacyToken.search = new URLSearchParams({
      u: Buffer.from(`${upstream.origin}/mbc/seg000.ts`).toString("base64url"),
      e: String(Math.floor(Date.now() / 1000) + 3600),
      s: "0".repeat(64),
    }).toString();
    const legacyTokenResponse = await fetch(legacyToken);
    assert.equal(legacyTokenResponse.status, 403);
  } finally {
    await app.close();
    await new Promise((resolve) => upstream.server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("瞬态连接重置后等待并自动复测一次", async () => {
  const segment = Buffer.alloc(4096);
  segment[0] = 0x47;
  segment[188] = 0x47;
  let manifestAttempts = 0;
  const upstream = http.createServer((request, response) => {
    const origin = `http://${request.headers.host}`;
    if (request.url === "/source.m3u") {
      response.writeHead(200, { "Content-Type": "audio/x-mpegurl" });
      response.end(`#EXTM3U
#EXTINF:-1 tvg-id="Flaky.kr",Flaky TV
${origin}/flaky.m3u8
`);
      return;
    }
    if (request.url === "/flaky.m3u8") {
      manifestAttempts += 1;
      if (manifestAttempts === 1) {
        request.socket.destroy();
        return;
      }
      response.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
      response.end(`#EXTM3U
#EXT-X-TARGETDURATION:4
#EXTINF:4,
segment.ts
`);
      return;
    }
    if (request.url === "/segment.ts") {
      response.writeHead(206, {
        "Content-Type": "video/mp2t",
        "Content-Length": segment.length,
        "Content-Range": `bytes 0-${segment.length - 1}/${segment.length}`,
      });
      response.end(segment);
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${upstream.address().port}`;
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "yuauxuan-retry-"));
  const app = await createApp({ dataDir, autoRefresh: false, scheduler: false });
  try {
    await app.service.updateSettings({
      sources: [{ id: "flaky", name: "波动源", url: `${origin}/source.m3u`, enabled: true }],
      probe: { concurrency: 1, timeoutMs: 3000, intervalMinutes: 15 },
      security: { allowPrivateUrls: true },
    });
    const result = await app.service.refreshNow({ runProbe: true });
    assert.equal(result.started, true);
    const channel = app.service.getPublicCatalog().channels.find(
      (item) => item.displayName === "Flaky TV",
    );
    assert.ok(channel);
    assert.equal(channel.bestStatus, "verified");
    assert.ok(manifestAttempts >= 2);
  } finally {
    await app.close();
    await new Promise((resolve) => upstream.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
