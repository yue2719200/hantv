import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const read = file => readFile(file, "utf8");

test("APK 内嵌代理不依赖系统 VPN 权限", async () => {
  const manifest = await read("android/app/src/main/AndroidManifest.xml");
  const gradle = await read("android/app/build.gradle");
  assert.doesNotMatch(manifest, /BIND_VPN_SERVICE|VpnService/);
  assert.match(gradle, /libmihomo-android-v0\.3\.22\.aar/);
  assert.match(gradle, /androidx\.webkit:webkit:/);
  assert.match(gradle, /abiFilters "arm64-v8a", "armeabi-v7a"/);
  assert.equal(JSON.parse(await read("package.json")).version, "0.5.5");
});

test("网络加速设置只在 APK 显示，订阅不进入频道表", async () => {
  const html = await read("sync/watch.html");
  const js = await read("sync/watch.js");
  assert.match(html, /<section id="proxy-section" hidden>/);
  assert.match(html, /id="proxyUrl" type="password"/);
  assert.match(js, /window\.AndroidTV\.proxyState/);
  assert.match(js, /saveProxySubscription/);
  assert.match(js, /openIkuuuLogin/);
  assert.doesNotMatch(js, /saveSetting\(["']proxy/i);
  const core = await read("android/app/src/main/java/com/yuauxuan/tv/ProxyCore.java");
  assert.match(core, /127\.0\.0\.1/);
  assert.match(core, /void checkHealth\(\)/);
  assert.match(core, /clearWebViewProxyBlocking\(\)/);
  assert.match(
    await read("android/app/src/main/java/com/yuauxuan/tv/LocalActivity.java"),
    /postDelayed\(healthCheck, 10_000\)/,
  );
  assert.match(await read("android/app/src/main/java/com/yuauxuan/tv/ProxyProfile.java"), /MANAGED_KEYS/);
});

test("新款默认语言为韩语且保留显式中文选择", async () => {
  const js = await read("sync/watch.js");
  const html = await read("sync/watch.html");
  assert.match(js, /readSetting\("lang", "ko"\)/);
  assert.match(html, /<html lang="ko">/);
  assert.match(html, /<option value="ko">한국어<\/option>/);
});

test("APK 原生播放器接入全屏控制并保留 HLS 兼容回退", async () => {
  const [page, js, nativePlayer, activity, core] = await Promise.all([
    read("sync/watch.html"),
    read("sync/watch.js"),
    read("android/app/src/main/java/com/yuauxuan/tv/LivePlayer.java"),
    read("android/app/src/main/java/com/yuauxuan/tv/LocalActivity.java"),
    read("android/app/src/main/java/com/yuauxuan/tv/ProxyCore.java"),
  ]);
  assert.match(page, /id="deck" hidden/);
  assert.match(page, /id="previousLive"/);
  assert.match(page, /id="switchQuality"/);
  assert.match(js, /function startNative/);
  assert.match(js, /function setupDeck/);
  assert.match(js, /window\.AndroidTV\.liveStart/);
  assert.match(nativePlayer, /setEnableDecoderFallback\(true\)/);
  assert.match(nativePlayer, /MimeTypes\.APPLICATION_MPD/);
  assert.match(nativePlayer, /MimeTypes\.APPLICATION_M3U8/);
  assert.match(activity, /livePosition/);
  assert.match(core, /Proxy playbackProxy\(\)/);
});
