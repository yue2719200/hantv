import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {checkVersionConsistency} from "../scripts/release.mjs";
import {readWatchSource} from "../scripts/watch-bundle.mjs";

const read = file => readFile(file, "utf8");

test("0.5.7 版本与发布缓存保持一致", async () => {
  const [pkg, lock, server, gradle, consistency] = await Promise.all([
    read("package.json"),
    read("package-lock.json"),
    read("src/server.mjs"),
    read("android/app/build.gradle"),
    checkVersionConsistency(),
  ]);
  assert.equal(JSON.parse(pkg).version, "0.5.7");
  assert.equal(JSON.parse(lock).version, "0.5.7");
  assert.match(server, /package\.json/);
  assert.match(gradle, /versionCode 19/);
  assert.match(gradle, /versionName "0\.5\.7"/);
  assert.deepEqual(consistency.issues, []);
});

test("通用页面与私人构建使用显式且可失败的注入点", async () => {
  const [watch, page, privateBuild, desktop, buildSync] = await Promise.all([
    read("sync/watch.html"),
    read("sync/page.html"),
    read("scripts/build-private.mjs"),
    read("scripts/desktop.mjs"),
    read("scripts/build-sync.mjs"),
  ]);
  assert.match(watch, /const runtime = \/\*RUNTIME\*\/\{\};/);
  assert.match(watch, /const seed = \/\*SEED\*\/null;/);
  assert.match(page, /const injectedConfig = \/\*PRIVATE_CONFIG\*\/null;/);
  for (const source of [privateBuild, desktop, buildSync]) {
    assert.match(source, /throw new Error\(/);
  }
  assert.match(privateBuild, /\/\*RUNTIME\*\/\{\}/);
  assert.match(privateBuild, /\/\*PRIVATE_CONFIG\*\/null/);
  assert.match(desktop, /\/\*RUNTIME\*\/\{\}/);
});

test("同步页、PWA 与 Android WebView 壳覆盖播放、筛选和遥控操作", async () => {
  const [page, manifest, sw, activity, watch] = await Promise.all([
    read("sync/page.html"),
    read("sync/site-manifest.webmanifest"),
    read("sync/site-sw.js"),
    read("android/app/src/main/java/com/yuauxuan/tv/LocalActivity.java"),
    readWatchSource(),
  ]);
  assert.match(page, /复制配对链接/);
  assert.match(page, /更新并上传/);
  assert.match(page, /privateMode/);
  assert.equal(JSON.parse(manifest).display, "standalone");
  assert.match(sw, /url\.pathname === "\/tv"/);
  assert.match(activity, /appassets\.androidplatform\.net/);
  assert.match(activity, /shouldInterceptRequest/);
  assert.match(activity, /MIXED_CONTENT_ALWAYS_ALLOW/);
  assert.match(activity, /onShowFileChooser/);
  assert.match(activity, /AndroidTV/);
  assert.match(activity, /tvHandleBack/);
  assert.match(activity, /tvRemoteKey/);
  assert.match(watch, /favorites\.add/);
  assert.match(watch, /good:/);
  assert.match(watch, /轮播节目/);
  assert.match(watch, /tvHandleBack/);
  assert.match(watch, /tvRemoteKey/);
});

test("公开 APK 使用脱敏底表，私人本地 APK 使用完整线路底表", async () => {
  const [buildSync, privateBuild, gradle, watch] = await Promise.all([
    read("scripts/build-sync.mjs"),
    read("scripts/build-private.mjs"),
    read("android/app/build.gradle"),
    readWatchSource(),
  ]);
  assert.match(buildSync, /snapshot\(lists, 0, true, snapshotOptions\)/);
  assert.match(buildSync, /loadSourcePolicy/);
  assert.match(buildSync, /work\/public-channels\.json/);
  assert.match(buildSync, /android\/app\/src\/public\/assets\/app-public\.html/);
  assert.match(buildSync, /const sources = \/\*SOURCES\*\/\[\];/);
  assert.match(privateBuild, /const local = snapshot\(lists, 0, false, privatePolicy\)/);
  assert.match(privateBuild, /created: Date\.now\(\)/);
  assert.match(privateBuild, /const seed = " \+ jsValue\(localSeed\)/);
  assert.match(privateBuild, /work\/local-channels\.json/);
  assert.match(privateBuild, /android\/app\/src\/local\/assets\/app-local\.html/);
  assert.match(gradle, /src\/public\/assets/);
  assert.match(gradle, /local \{\s*initWith debug\s*versionNameSuffix "-local"\s*debuggable false\s*minifyEnabled true\s*shrinkResources true/);
  assert.match(gradle, /ENTRY_ASSET/);
  assert.match(gradle, /app-public\.html/);
  assert.match(gradle, /app-local\.html/);
  assert.match(watch, /seedCreated > cachedCreated/);
});
