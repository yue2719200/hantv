import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {readWatchSource} from "../scripts/watch-bundle.mjs";

const read = file => readFile(file,"utf8");

test("APK 真正复用原生引擎（stop 不释放 engine）并支持真实音视频轨道选择", async () => {
  const [player, html, watch] = await Promise.all([
    read("android/app/src/main/java/com/yuauxuan/tv/LivePlayer.java"),
    read("sync/watch.html"),
    readWatchSource(),
  ]);
  assert.match(player,/private void ensureEngine\(\)/);
  assert.match(player,/stopPlayback\(\);\s+generation = token/);
  assert.match(player,/if \("stop"\.equals\(action\)\)\s*\{\s*stopPlayback\(\);/);
  assert.doesNotMatch(player,/case "stop":\s*close\(\)/);
  assert.match(player,/new DefaultLoadControl\.Builder\(\)/);
  assert.match(player,/setHandleAudioBecomingNoisy\(true\)/);
  assert.match(player,/setOverrideForType\(new TrackSelectionOverride/);
  assert.match(player,/emit\("audios", audios\.toString\(\)\)/);
  assert.match(html,/id="switchAudio" hidden/);
  assert.match(watch,/event==="audios"/);
  assert.match(watch,/liveCommand\("audio",next\.id\)/);
  assert.match(watch,/currentLevels\[index\]\?\.id \|\| 0/);
});

test("APK 恢复后台前播放状态、防返回键锁死、兼容动态亮度上限且区分媒体键", async () => {
  const [activity, player, watch] = await Promise.all([
    read("android/app/src/main/java/com/yuauxuan/tv/LocalActivity.java"),
    read("android/app/src/main/java/com/yuauxuan/tv/LivePlayer.java"),
    readWatchSource(),
  ]);
  assert.match(activity,/case KeyEvent\.KEYCODE_MEDIA_PLAY:\s+return "play"/);
  assert.match(activity,/case KeyEvent\.KEYCODE_MEDIA_PAUSE:\s+return "pause"/);
  assert.match(activity,/live\.pauseForBackground\(\)/);
  assert.match(activity,/live\.resumeAfterBackground\(\)/);
  assert.match(activity,/resumeHtmlOnReturn/);
  assert.match(activity,/public void liveHtmlState\(boolean playing\)/);
  assert.match(activity,/backTimeout/);
  assert.match(activity,/config_screenBrightnessSettingMaximum/);
  assert.match(player,/boolean pauseForBackground\(\)/);
  assert.match(player,/void resumeAfterBackground\(\)/);
  assert.match(watch,/if \(action === "play"\)/);
  assert.match(watch,/if \(action === "pause"\)/);
  assert.match(watch,/liveHtmlState/);
});

test("播放器记住上次实际播放的频道但不自动起播", async () => {
  const [watch, html] = await Promise.all([readWatchSource(),read("sync/watch.html")]);
  assert.match(watch,/function rememberPlaybackChannel\(channel\)/);
  assert.match(watch,/rememberPlaybackChannel\(current\)/);
  assert.match(watch,/saveSetting\("lastChannel",key\)/);
  assert.match(watch,/choose\(startupChannel\(\),false\)/);
  assert.doesNotMatch(watch,/choose\(startupChannel\(\),true\)/);
  assert.doesNotMatch(html,/lastChannel/);
});
