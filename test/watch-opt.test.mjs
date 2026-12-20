import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const read = file => readFile(file,"utf8");

test("单文件播放器保留构建注入点且合并后的脚本可解析", async () => {
  const [html,watch,...modules] = await Promise.all([
    read("sync/watch.html"),
    read("sync/watch.js"),
    read("src/m3u.mjs"),
    read("src/ranking.mjs"),
    read("sync/snapshot.mjs"),
    read("sync/playback.mjs"),
  ]);
  assert.match(html,/const runtime = \/\*RUNTIME\*\/\{\};/);
  assert.match(html,/const seed = \/\*SEED\*\/null;/);
  for (const marker of [
    "let pairing = readSetting(\"pair\",null);",
    "apply(latest,false,true);",
    "} else sync(pairing);",
    "id=\"host\" placeholder",
    "id=\"code\" maxlength",
    "id=\"pair\"",
    "id=\"forget\"",
    "id=\"refresh\"",
    "id=\"settings\"",
    "id=\"note\"",
    "player.loadSource(resolved.url)",
    "video.src=url",
    "let target=url;",
    "const token = ++run;",
    "Math.min(PROBE_CONCURRENCY",
    "setTimeout(next,14000)",
  ]) {
    assert.ok(html.includes(marker) || watch.includes(marker), "缺少兼容注入点：" + marker);
  }
  const code = modules.join("\n").replace(/^import .*;$/gm,"").replace(/^export /gm,"");
  const bundle = "const shortHash = value => value; const sources = [];\n"+code;
  assert.doesNotThrow(()=>new Function(
    "const runtime = {}; const seed = {channels:[]};\n"+bundle+"\n"+watch
  ));
  assert.match(watch,/runtimeConfig\.routes/);
  assert.match(watch,/runtimeConfig\.owner/);
});

test("播放器提供中韩界面、电视遥控器桥接和不中断的并行复测", async () => {
  const [html,watch] = await Promise.all([read("sync/watch.html"),read("sync/watch.js")]);
  assert.match(html,/id="lang"/);
  assert.match(html,/>中文<\/option>/);
  assert.match(html,/>한국어<\/option>/);
  assert.match(html,/lang="ko"/);
  assert.match(watch,/readSetting\("lang", "ko"\)/);
  assert.ok(html.indexOf('>한국어</option>') < html.indexOf('>中文</option>'));
  assert.match(html,/id="lan"/);
  assert.match(html,/id="exit"/);
  assert.match(watch,/const I18N = \{/);
  assert.match(watch,/window\.tvHandleBack = tvHandleBack/);
  assert.match(watch,/window\.tvRemoteKey = tvRemoteKey/);
  assert.match(watch,/AndroidTV\.openHub/);
  assert.match(watch,/PROBE_TIMEOUT_MS = 6500/);
  const playBody = watch.slice(watch.indexOf("function play(urls"),watch.indexOf("function nextUri"));
  assert.ok(playBody.length>0);
  assert.doesNotMatch(playBody,/cancelProbe/);
  assert.doesNotMatch(playBody,/generation\+\+/);
  assert.match(watch,/const takeTask = \(\) =>/);
  assert.match(watch,/function apply\(data, cloud = false, deferWhilePlaying = false\)/);
  assert.match(watch,/apply\(latest,false,true\)/);
  assert.match(watch,/deferredCatalog/);
  assert.match(watch,/window\.AndroidTV\?\.isTv\?\.\(\)/);
  assert.match(html,/body\.touch-layout/);
});
