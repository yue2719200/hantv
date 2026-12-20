import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const read = file => readFile(file,"utf8");

test("APK 复用原生引擎并支持真实音视频轨道选择", async () => {
  const [player, html, watch] = await Promise.all([
    read("android/app/src/main/java/com/yuauxuan/tv/LivePlayer.java"),
    read("sync/watch.html"),
    read("sync/watch.js"),
  ]);
  assert.match(player,/private void ensureEngine\(\)/);
  assert.match(player,/stopPlayback\(\);\s+generation = token/);
  assert.match(player,/new DefaultLoadControl\.Builder\(\)/);
  assert.match(player,/setHandleAudioBecomingNoisy\(true\)/);
  assert.match(player,/setOverrideForType\(new TrackSelectionOverride/);
  assert.match(player,/emit\("audios", audios\.toString\(\)\)/);
  assert.match(html,/id="switchAudio" hidden/);
  assert.match(watch,/event==="audios"/);
  assert.match(watch,/liveCommand\("audio",next\.id\)/);
  assert.match(watch,/currentLevels\[index\]\?\.id \|\| 0/);
});

test("APK 恢复后台前播放状态且区分媒体播放暂停键", async () => {
  const [activity, player, watch] = await Promise.all([
    read("android/app/src/main/java/com/yuauxuan/tv/LocalActivity.java"),
    read("android/app/src/main/java/com/yuauxuan/tv/LivePlayer.java"),
    read("sync/watch.js"),
  ]);
  assert.match(activity,/case KeyEvent\.KEYCODE_MEDIA_PLAY:\s+return "play"/);
  assert.match(activity,/case KeyEvent\.KEYCODE_MEDIA_PAUSE:\s+return "pause"/);
  assert.match(activity,/live\.pauseForBackground\(\)/);
  assert.match(activity,/live\.resumeAfterBackground\(\)/);
  assert.match(activity,/resumeHtmlOnReturn/);
  assert.match(player,/boolean pauseForBackground\(\)/);
  assert.match(player,/void resumeAfterBackground\(\)/);
  assert.match(watch,/if \(action === "play"\)/);
  assert.match(watch,/if \(action === "pause"\)/);
});

test("播放器记住上次实际播放的频道但不自动起播", async () => {
  const [watch, html] = await Promise.all([read("sync/watch.js"),read("sync/watch.html")]);
  assert.match(watch,/function rememberPlaybackChannel\(channel\)/);
  assert.match(watch,/rememberPlaybackChannel\(current\)/);
  assert.match(watch,/saveSetting\("lastChannel",key\)/);
  assert.match(watch,/choose\(startupChannel\(\),false\)/);
  assert.doesNotMatch(watch,/choose\(startupChannel\(\),true\)/);
  assert.doesNotMatch(html,/lastChannel/);
});
