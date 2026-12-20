import { parseM3u } from "../src/m3u.mjs";
import { channelPriority, compareChannels, isReplay } from "../src/ranking.mjs";

export const regions = {
  "SBS CJB":"清州", "SBS G1":"江原", "SBS JIBS":"济州", "SBS JTV":"全州",
  "SBS KBC":"光州", "SBS KNN":"釜山", "SBS TBC":"大邱", "SBS UBC":"蔚山",
};

export function broadcastPriority(channel) {
  return Object.prototype.hasOwnProperty.call(regions,channel.displayName) ? 10 : channelPriority(channel);
}

export function liveChannels(channels) {
  return channels.filter(channel=>!channel.replay && !isReplay(channel));
}

export function rankedLive(channels, health, cutoff) {
  const entries = channels.map(channel=>{
    const records = channel.urls.map(url=>health.get(url));
    const available = records.some(record=>record?.state==="ok" && record.checkedAt>=cutoff);
    const previous = records.some(record=>record?.state==="ok");
    const failed = records.every(record=>record?.state==="bad");
    const tier = available ? 0 : previous ? 1 : failed ? 3 : 2;
    return {channel,tier,priority:broadcastPriority(channel)};
  });
  entries.sort((left,right)=>left.tier-right.tier || left.priority-right.priority ||
    compareChannels(left.channel,right.channel));
  return entries.map(entry=>entry.channel);
}

function matchesUrlRule(address, rule) {
  if (!rule || rule.host !== address.hostname) return false;
  if (rule.pathname && rule.pathname !== address.pathname) return false;
  if (rule.pathnamePrefix && !address.pathname.startsWith(rule.pathnamePrefix)) return false;
  if (rule.pathnameSuffix && !address.pathname.endsWith(rule.pathnameSuffix)) return false;
  return true;
}

function allowsEntry(entry, index, policy) {
  const sourceId = Array.isArray(policy.sourceIds) ? policy.sourceIds[index] : undefined;
  const filter = Array.isArray(policy.sourceFilters)
    ? policy.sourceFilters.find(item => item?.source === sourceId)
    : null;
  if (!filter?.allowedHosts) return true;
  try {
    return filter.allowedHosts[entry.displayName] === new URL(entry.url).hostname;
  } catch {
    return false;
  }
}

export function supportedUrl(raw, urlRules = []) {
  let address;
  try { address = new URL(raw); } catch {return false}
  const host = address.hostname;
  if (!/^https?:$/.test(address.protocol) || address.username || address.password ||
      !host.includes(".") || /(^|\.)(localhost|local|internal|lan|home|arpa)$/i.test(host)) return false;
  if (/^[\d.]+$/.test(host)) {
    const [first,second,third] = host.split(".").map(Number);
    if ([0,10,127].includes(first) || first>=224 ||
        first===100 && second>=64 && second<=127 ||
        first===169 && second===254 || first===172 && second>=16 && second<=31 ||
        first===192 && [0,168].includes(second) ||
        first===198 && ([18,19].includes(second) || second===51 && third===100) ||
        first===203 && second===0 && third===113) return false;
  }
  return /\.(?:m3u8|mpd|ts|m2ts|flv|mp4|m4v|mkv|webm)$/i.test(address.pathname) ||
    urlRules.some(rule => matchesUrlRule(address, rule));
}

export function snapshot(lists, created = Date.now(), seed = false, policy = {}) {
  const urlRules = Array.isArray(policy.urlRules) ? policy.urlRules : [];
  const activeRules = seed ? [] : urlRules;
  const groups = new Map();
  const owners = new Map();
  for (const [index,list] of lists.entries()) {
    const sourceId = Array.isArray(policy.sourceIds) ? policy.sourceIds[index] : "source";
    let entries = parseM3u(list, {id:sourceId || "source"});
    entries = entries.filter(entry => allowsEntry(entry, index, policy));
    if (index >= 2 && !entries.length) continue;
    if (!entries.length) throw new Error("列表为空，保留原频道表");
    for (const item of entries) {
      if (!supportedUrl(item.url, activeRules)) continue;
      const address = new URL(item.url);
      const displayName = item.displayName;
      const preferred = activeRules.find(rule => rule?.preferName && matchesUrlRule(address, rule));
      if (preferred && preferred.preferName !== displayName) continue;
      const replay = isReplay({ displayName, group: item.groupTitle });
      const key = String(replay) + ":" + (item.nameKey || displayName);
      if (!groups.has(key)) groups.set(key, {displayName, replay, urls: []});
      const group = groups.get(key);
      if (!group.urls.includes(item.url)) group.urls.push(item.url);
      if (!owners.has(item.url)) owners.set(item.url, key);
      if (owners.get(item.url) !== key) owners.set(item.url, null);
    }
  }
  const channels = liveChannels([...groups.values()]).map(group => {
    const unique = group.urls.filter(url => owners.get(url));
    const urls = seed ? unique.filter(url=>!new URL(url).search) : unique;
    return seed && urls.length<unique.length ? {...group,urls,pending:true} : {...group,urls};
  }).filter(group => group.urls.length || group.pending).sort((left, right) =>
    broadcastPriority(left) - broadcastPriority(right) || compareChannels(left, right));
  if (!channels.length) throw new Error("没有可直接尝试的 HLS 地址");
  return {schema: 1, revision: 4, created, ...(activeRules.length ? {urlRules: activeRules} : {}), channels};
}

export async function seal(data, code) {
  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(code));
  const key = await crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({name:"AES-GCM",iv}, key, encoder.encode(JSON.stringify(data)));
  const output = new Uint8Array(12 + encrypted.byteLength);
  output.set(iv);
  output.set(new Uint8Array(encrypted), 12);
  return output;
}
