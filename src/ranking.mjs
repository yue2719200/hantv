import { normalizeNameKey } from "./m3u.mjs";

const MAIN_CHANNEL_PRIORITIES = new Map([
  ["kbs1", 0],
  ["kbs2", 1],
  ["mbc", 2],
  ["sbs", 3],
  ["tvn", 4],
  ["jtbc", 5],
  ["tvchosun", 6],
  ["mbn", 7],
  ["channela", 8],
  ["ena", 9],
]);

const FAMILY_PRIORITIES = [
  ["kbs", 20],
  ["mbc", 21],
  ["sbs", 22],
  ["tvn", 23],
  ["jtbc", 24],
  ["tvchosun", 25],
  ["mbn", 26],
  ["channela", 27],
  ["ena", 28],
  ["arirang", 29],
  ["ytn", 30],
  ["ebs", 31],
];

const replayPattern = /정주행|다시보기|재방송|몰아보기|轮播|重播|循环播放|\b(?:reruns?|replays?|loop)\b/i;

export function isReplay(channel) {
  return replayPattern.test(channel.group || "") || replayPattern.test(channel.displayName || "");
}

export function channelPriority(channel) {
  if (isReplay(channel)) return 100;
  const key = normalizeNameKey(channel.displayName || channel.name);
  return MAIN_CHANNEL_PRIORITIES.get(key)
    ?? FAMILY_PRIORITIES.find(([prefix]) => key.startsWith(prefix))?.[1]
    ?? 50;
}

const koreanNames = new Intl.Collator("ko", { numeric: true });

export function compareChannels(left, right) {
  return channelPriority(left) - channelPriority(right)
    || koreanNames.compare(left.displayName, right.displayName);
}
