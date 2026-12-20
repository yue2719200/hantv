import test from "node:test";
import assert from "node:assert/strict";
import { compareChannels } from "../src/ranking.mjs";

function channel(displayName, overrides = {}) {
  const candidates = overrides.candidates || [
    { id: `${displayName}-1`, rawName: displayName, displayName, probe: { status: "verified" } },
  ];
  return {
    name: displayName,
    displayName,
    aliases: [],
    candidates,
    candidateCount: candidates.length,
    availableCount: overrides.availableCount ?? candidates.length,
    bestStatus: overrides.bestStatus || "verified",
    ...overrides,
  };
}

test("大平台主台按指定顺序优先排列", () => {
  const expected = [
    "TV Chosun",
    "MBN",
    "JTBC",
    "tvN",
    "SBS",
    "MBC",
    "KBS 2TV",
    "KBS 1TV",
    "Arirang TV",
    "ENA",
    "Channel A",
  ];
  const channels = [...expected].reverse().map((name) => channel(name));
  assert.deepEqual(
    channels.sort(compareChannels).map((item) => item.displayName),
    [
      "KBS 1TV",
      "KBS 2TV",
      "MBC",
      "SBS",
      "tvN",
      "JTBC",
      "TV Chosun",
      "MBN",
      "Channel A",
      "ENA",
      "Arirang TV",
    ],
  );
});

test("直播顺序不随备用线路数量和网络波动变化", () => {
  const live = channel("Alpha", { candidateCount: 5, bestStatus: "offline" });
  assert.ok(compareChannels(live, channel("Beta")) < 0);
  assert.ok(compareChannels(channel("KBS 1TV", { bestStatus: "offline" }), channel("SBS")) < 0);
});

test("节目轮播统一排在全部直播后面，包括大台旗下节目", () => {
  const live = channel("其他直播");
  for (const replay of [
    channel("SBS 닥터스 정주행"),
    channel("tvn 삼시세끼", { group: "정주행채널" }),
    channel("MBC 重播"),
  ]) {
    assert.ok(compareChannels(live, replay) < 0);
  }
});
