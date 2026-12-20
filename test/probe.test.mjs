import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { probeCandidate } from "../src/probe.mjs";

async function startFixtureServer() {
  const segment = Buffer.alloc(4096);
  segment[0] = 0x47;
  segment[188] = 0x47;
  const server = http.createServer((request, response) => {
    const origin = `http://${request.headers.host}`;
    if (request.url === "/master.m3u8") {
      response.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
      response.end(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2100000,RESOLUTION=1280x720
variant/media.m3u8
`);
      return;
    }
    if (request.url === "/variant/media.m3u8") {
      response.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
      response.end(`#EXTM3U
#EXT-X-TARGETDURATION:4
#EXTINF:4,
seg000.ts
`);
      return;
    }
    if (request.url === "/variant/seg000.ts") {
      response.writeHead(206, {
        "Content-Type": "video/mp2t",
        "Content-Length": segment.length,
        "Content-Range": `bytes 0-${segment.length - 1}/${segment.length}`,
      });
      response.end(segment);
      return;
    }
    if (request.url === "/raw.ts") {
      response.writeHead(200, { "Content-Type": "video/mp2t" });
      response.end(segment);
      return;
    }
    if (request.url === "/denied") {
      response.writeHead(403, { "Content-Type": "text/plain" });
      response.end("forbidden");
      return;
    }
    if (request.url === "/html") {
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end("<!doctype html><html><body>not a stream</body></html>");
      return;
    }
    if (request.url === "/wrong-manifest") {
      response.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
      response.end("<html>not hls</html>");
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test("HLS 清单与分片探测成功并读取清晰度", async () => {
  const fixture = await startFixtureServer();
  try {
    const result = await probeCandidate(
      { id: "a", url: `${fixture.baseUrl}/master.m3u8` },
      { allowPrivateUrls: true, timeoutMs: 3000 },
    );
    assert.equal(result.status, "verified");
    assert.equal(result.protocol, "hls");
    assert.equal(result.resolution, "720p");
    assert.ok(result.bytesRead >= 1024);
  } finally {
    await new Promise((resolve) => fixture.server.close(resolve));
  }
});

test("原始 MPEG-TS、403 与 HTML 假流分类正确", async () => {
  const fixture = await startFixtureServer();
  try {
    const settings = { allowPrivateUrls: true, timeoutMs: 3000 };
    const ts = await probeCandidate({ id: "ts", url: `${fixture.baseUrl}/raw.ts` }, settings);
    assert.equal(ts.status, "verified");
    assert.equal(ts.protocol, "mpegts");

    const denied = await probeCandidate({ id: "denied", url: `${fixture.baseUrl}/denied` }, settings);
    assert.equal(denied.status, "blocked");
    assert.equal(denied.reason, "access_denied");
    assert.equal(denied.httpStatus, 403);

    const html = await probeCandidate({ id: "html", url: `${fixture.baseUrl}/html` }, settings);
    assert.equal(html.status, "offline");
    assert.equal(html.reason, "html_not_stream");

    const badManifest = await probeCandidate(
      { id: "bad-manifest", url: `${fixture.baseUrl}/wrong-manifest` },
      settings,
    );
    assert.equal(badManifest.status, "offline");
    assert.equal(badManifest.reason, "invalid_hls_manifest");
  } finally {
    await new Promise((resolve) => fixture.server.close(resolve));
  }
});

test("未知协议不发起网络请求", async () => {
  const result = await probeCandidate({ id: "udp", url: "udp://239.0.0.1:1234" });
  assert.equal(result.status, "unsupported");
  assert.equal(result.reason, "unsupported_protocol");
});
