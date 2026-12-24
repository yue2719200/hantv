import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {readWatchSource} from "../scripts/watch-bundle.mjs";

const read = file => readFile(file, "utf8");

test("APK 内嵌代理不依赖系统 VPN 权限且支持 ABI 分包", async () => {
  const manifest = await read("android/app/src/main/AndroidManifest.xml");
  const gradle = await read("android/app/build.gradle");
  assert.doesNotMatch(manifest, /BIND_VPN_SERVICE|VpnService/);
  assert.match(gradle, /libmihomo-android-v0\.3\.22\.aar/);
  assert.match(gradle, /androidx\.webkit:webkit:/);
  assert.match(gradle, /include "arm64-v8a", "armeabi-v7a"/);
  assert.match(gradle, /universalApk true/);
  assert.equal(JSON.parse(await read("package.json")).version, "0.5.7");
});

test("网络加速设置只在 APK 显示，订阅不进入频道表且使用事件推送", async () => {
  const html = await read("sync/watch.html");
  const js = await readWatchSource();
  assert.match(html, /<section id="proxy-section" hidden>/);
  assert.match(html, /id="proxyUrl" type="password"/);
  assert.match(js, /window\.AndroidTV\.proxyState/);
  assert.match(js, /window\.onProxyState\s*=/);
  assert.doesNotMatch(js, /setInterval\(pollProxyState,\s*1200\)/);
  assert.match(js, /saveProxySubscription/);
  assert.match(js, /openIkuuuLogin/);
  assert.doesNotMatch(js, /saveSetting\(["']proxy/i);
  const core = await read("android/app/src/main/java/com/yuauxuan/tv/ProxyCore.java");
  assert.match(core, /127\.0\.0\.1/);
  assert.match(core, /void checkHealth\(\)/);
  assert.match(core, /clearWebViewProxyBlocking\(\)/);
  assert.match(core, /static int\[\] downloadPorts/);
  assert.match(core, /webViewBypassRules\(\)/);
  assert.match(core, /needsGeoRefresh\(/);
  assert.match(core, /AtomicLong opSeq/);
  const mainAct = await read("android/app/src/main/java/com/yuauxuan/tv/MainActivity.java");
  assert.match(mainAct, /YuanXuanTVAndroid\/" \+ BuildConfig\.VERSION_NAME/);
  assert.match(mainAct, /backTimeout/);
  assert.match(
    await read("android/app/src/main/java/com/yuauxuan/tv/LocalActivity.java"),
    /postDelayed\(healthCheck, 10_000\)/,
  );
  const profile = await read("android/app/src/main/java/com/yuauxuan/tv/ProxyProfile.java");
  assert.match(profile, /MANAGED_KEYS/);
  assert.match(profile, /"mode"/);
  assert.match(profile, /"dns"\.equalsIgnoreCase|equals\(currentTopKey\)/);
});

test("新款默认语言为韩语且保留显式中文选择", async () => {
  const js = await readWatchSource();
  const html = await read("sync/watch.html");
  assert.match(js, /readSetting\("lang", "ko"\)/);
  assert.match(html, /<html lang="ko">/);
  assert.match(html, /<option value="ko">한국어<\/option>/);
});

test("APK 原生播放器接入全屏控制并保留 HLS 兼容回退", async () => {
  const [page, js, nativePlayer, activity, core] = await Promise.all([
    read("sync/watch.html"),
    readWatchSource(),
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
  assert.match(nativePlayer, /clearOverridesOfType\(C\.TRACK_TYPE_VIDEO\)/);
  assert.match(nativePlayer, /httpClient\.dispatcher\(\)\.cancelAll\(\)/);
  assert.match(activity, /livePosition/);
  assert.match(core, /Proxy playbackProxy\(\)/);
});
