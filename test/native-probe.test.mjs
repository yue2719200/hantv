import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {readWatchSource} from "../scripts/watch-bundle.mjs";

const read = file => readFile(file,"utf8");

test("APK 原生预检复用应用代理且支持截断保护与完整媒体嗅探", async () => {
  const [probe, activity, watch] = await Promise.all([
    read("android/app/src/main/java/com/yuauxuan/tv/StreamProbe.java"),
    read("android/app/src/main/java/com/yuauxuan/tv/LocalActivity.java"),
    readWatchSource(),
  ]);
  assert.match(probe,/TOTAL_TIMEOUT_MS = 6500/);
  assert.match(probe,/followRedirects\(false\)/);
  assert.match(probe,/proxySupplier\.get\(\)/);
  assert.match(probe,/MAX_RESOURCES = 10/);
  assert.match(probe,/newFixedThreadPool\(8/);
  assert.match(probe,/加密直播流/);
  assert.match(probe,/boolean truncated/);
  assert.match(probe,/evictConnections\(\)/);
  assert.match(activity,/new StreamProbe\(/);
  assert.match(activity,/proxyCore::playbackProxy/);
  assert.match(activity,/window\.liveProbeResult/);
  assert.match(watch,/typeof window\.AndroidTV\?\.liveProbe === "function"/);
  assert.match(watch,/async function probeBrowser/);
  assert.match(watch,/probeNative\(target,epoch\)/);
  assert.match(watch,/source:"native"/);
});

test("原生预检支持取消、超时与旧浏览器限制缓存迁移", async () => {
  const [watch, activity] = await Promise.all([
    readWatchSource(),
    read("android/app/src/main/java/com/yuauxuan/tv/LocalActivity.java"),
  ]);
  assert.match(activity,/public void liveProbeCancel\(int id\)/);
  assert.match(watch,/liveProbeCancel\?\.\(id\)/);
  assert.match(watch,/PROBE_TIMEOUT_MS \+ 1000/);
  assert.match(watch,/cancelNativeProbes\(\);/);
  assert.match(watch,/record\.state==="unknown" && record\.source!=="native"/);
  assert.match(watch,/source: typeof record\.source/);
  assert.match(watch,/lineUnknown:"本机未能预检，待试播"/);
  assert.match(watch,/lineUnknown:"이 기기에서 사전 검사 불가 · 시험 재생"/);
});
