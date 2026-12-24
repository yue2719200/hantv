import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {checkPublicPath, scanPublicArtifact, scanPublicContent} from "../scripts/public-audit.mjs";

test("公开审计会拒绝凭据、私有地址与真实播放列表链接", () => {
  const privateHost = ["https://", "private-demo", ".workers.dev"].join("");
  const playlist = ["https://", "cdn.provider.com/live/", "channel.m3u8"].join("");
  assert.ok(scanPublicContent("README.md", `地址 ${privateHost}`).some(item => item.rule === "concrete-worker-host"));
  assert.ok(scanPublicContent("notes.md", `源 ${playlist}`).some(item => item.rule === "public-playlist-or-media-url"));
  assert.ok(scanPublicContent("config.json", `{"token":"${"a".repeat(64)}"}`).some(item => item.rule === "hardcoded-secret-field"));
  const personalPath = ["C:", "Users", "someone", "project"].join("/");
  assert.ok(scanPublicContent("notes.md", personalPath).some(item => item.rule === "personal-windows-path"));
  assert.ok(scanPublicContent("renamed.txt", "#EXTM3U\n#EXTINF:-1,News\nlive").some(item => item.rule === "raw-playlist-content"));
});

test("公开审计拒绝会把频道表、订阅或生成产物带入仓库的路径", () => {
  for (const file of [
    "data/config.json",
    "work/site/index.html",
    "outputs/TV-Home.html",
    "android/app/src/local/assets/channels.json",
    "android/app/src/main/assets/channels.json",
    "android/app/src/main/assets/app-public.html",
    "android/app/src/public/assets/app-public.html",
    "wrangler.jsonc",
    "TV-Home.html",
    "secrets/sync-private.json",
  ]) {
    assert.ok(checkPublicPath(file).length > 0, file);
  }
  assert.equal(checkPublicPath("source-presets.example.json").length, 0);
  assert.equal(checkPublicPath("public-data/channels.json").length, 0);
  assert.equal(checkPublicPath("public-data/public-site.json").length, 0);
  assert.equal(checkPublicPath("android/app/src/main/java/com/yuauxuan/tv/StreamProbe.java").length, 0);
});

test("公开审计允许示例域名与测试域名", () => {
  assert.equal(scanPublicContent("test/sample.test.mjs", 'const u = "https://example.invalid/demo.m3u8";').length, 0);
  assert.equal(scanPublicContent("test/sample.test.mjs", 'const u = "http://127.0.0.1/live.ts";').length, 0);
});

test("公开数据只允许无凭据、无查询参数的频道表和单独登记的公网站点", () => {
  const basic = JSON.stringify({channels:[{displayName:"Demo",urls:["https://example.invalid/live.m3u8"]}]});
  assert.equal(scanPublicContent("public-data/channels.json", basic).length, 0);
  const withQuery = JSON.stringify({channels:[{displayName:"Demo",urls:["https://example.invalid/live.m3u8?token=1"]}]});
  assert.ok(scanPublicContent("public-data/channels.json", withQuery).some(item => item.rule === "public-channel-unsafe-url"));
  const privateHost = JSON.stringify({channels:[{displayName:"Demo",urls:["http://127.0.0.1/live.m3u8"]}]});
  assert.ok(scanPublicContent("public-data/channels.json", privateHost).some(item => item.rule === "public-channel-unsafe-url"));
  const withRules = JSON.stringify({urlRules:[{host:"example.invalid"}],channels:[]});
  assert.ok(scanPublicContent("public-data/channels.json", withRules).some(item => item.rule === "public-channel-private-rules"));
  const siteUrl = ["https://","public-demo",".workers.dev/"].join("");
  const site = JSON.stringify({url:siteUrl,visibility:"public",data:"sanitized-only",service:"cloudflare-worker"});
  assert.equal(scanPublicContent("public-data/public-site.json", site).length, 0);
  assert.ok(scanPublicContent("README.md", site).some(item => item.rule === "concrete-worker-host"));
});

test("源码不内置具体电视源或真实 Worker 地址", async () => {
  const [config, hubApp, buildSync, buildPrivate, desktop] = await Promise.all([
    readFile("src/config.mjs", "utf8"),
    readFile("public/app.js", "utf8"),
    readFile("scripts/build-sync.mjs", "utf8"),
    readFile("scripts/build-private.mjs", "utf8"),
    readFile("scripts/desktop.mjs", "utf8"),
  ]);
  for (const source of [config, hubApp, buildSync, buildPrivate, desktop]) {
    assert.doesNotMatch(source, /raw\.githubusercontent\.com|workers\.dev/i);
    assert.equal(scanPublicContent("source.txt", source).filter(item => item.rule === "public-playlist-or-media-url").length, 0);
  }
  assert.match(buildSync, /loadBuildSources/);
  assert.match(buildSync, /--demo/);
  assert.match(config, /sources: \[\]/);
  assert.match(hubApp, /const DEFAULT_SOURCES = \[\];/);
});

test("公开构建产物审计会拦截非空 sources、私有策略和凭据", () => {
  const cleanHtml = 'const sources = /*SOURCES*/[]; const sourcePolicy = /*POLICY*/{}; const seed = {"channels":[{"displayName":"Demo","urls":["https://example.invalid/live.m3u8"]}]};';
  assert.equal(scanPublicArtifact("work/site/index.html", cleanHtml).length, 0);
  const leakedSources = 'const sources = ["https://example.org/private.m3u"]; const sourcePolicy = /*POLICY*/{};';
  assert.ok(scanPublicArtifact("work/site/index.html", leakedSources).some(item => item.rule === "public-artifact-embedded-sources"));
  const leakedPolicy = 'const sources = /*SOURCES*/[]; const sourcePolicy = {"urlRules":[{"host":"example.invalid","pathnameSuffix":".php"}]};';
  assert.ok(scanPublicArtifact("outputs/TV.html", leakedPolicy).some(item => item.rule === "public-artifact-embedded-policy"));
});
